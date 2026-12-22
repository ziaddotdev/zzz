import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  ICE_CONNECT_TIMEOUT_MS,
  LONG_POLL_TIMEOUT_MS,
  MAX_EVENT_QUEUE,
  MAX_REQUEST_BODY_BYTES,
  OFFER_WAIT_TIMEOUT_MS,
  RING_TIMEOUT_MS,
  SESSION_IDLE_TIMEOUT_MS,
  WEB_HTTPS_PORT,
  type CallOrigin,
  type EndReason,
  type ErrorCode,
  type HostActiveCall,
  type HostSignalRecord,
  type HostSnapshot,
  type IceCandidatePayload,
  type PeerInfo,
  type WebEvent,
} from './src/shared/protocol.ts';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type NewWebEvent = DistributiveOmit<WebEvent, 'seq'>;

const PORT = 3000;
const ROOT_DIR = process.cwd();

// ---------------------------------------------------------------------------
// Utility: mDNS .local candidate rewriting (Spec §8.4)
// ---------------------------------------------------------------------------
function rewriteCandidate(raw: string, remoteIp: string): {
  candidate: string;
  rewrittenFrom?: string;
} {
  const parts = raw.split(' ');
  const hostToken = parts[4];
  if (parts.length > 4 && typeof hostToken === 'string' && hostToken.toLowerCase().endsWith('.local')) {
    const cleanIp = remoteIp.replace(/^::ffff:/, '') || '192.168.1.10';
    parts[4] = cleanIp;
    return { candidate: parts.join(' '), rewrittenFrom: hostToken };
  }
  return { candidate: raw };
}

function getClientIp(req: Request): string {
  const raw = req.socket.remoteAddress || '192.168.1.10';
  return raw.replace(/^::ffff:/, '') || '192.168.1.10';
}

function formatTime(): string {
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------------------
// WebSession & WebGateway & CallEngine state (Spec §5, §6, §7)
// ---------------------------------------------------------------------------
interface LongPollWaiter {
  after: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (events: WebEvent[]) => void;
}

interface ActiveSession {
  token: string;
  sessionId: string;
  name: string;
  connectedAt: number;
  lastActivityAt: number;
  events: WebEvent[];
  nextSeq: number;
  waiters: LongPollWaiter[];
}

class IntercomGateway {
  serverEnabled = true;
  lanIp = '192.168.1.5';
  readonly selfDevice: PeerInfo = {
    id: 'device-a-hosting-phone',
    name: 'تليفون زياد (المضيف)',
    online: true,
    busy: false,
    isSelf: true,
  };

  peers: PeerInfo[] = [
    { id: 'device-b-living-room', name: 'تليفون الصالة', online: true, busy: false },
    { id: 'device-c-office', name: 'تليفون المكتب', online: true, busy: false },
    { id: 'device-d-kitchen', name: 'تليفون المطبخ', online: false, busy: false },
  ];

  session: ActiveSession | null = null;
  activeCall: HostActiveCall | null = null;
  recentSignals: HostSignalRecord[] = [];
  private signalCounter = 1;

  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private offerTimer: ReturnType<typeof setTimeout> | null = null;
  private iceTimer: ReturnType<typeof setTimeout> | null = null;
  private hostListeners = new Set<() => void>();

  constructor() {
    setInterval(() => {
      if (this.session && Date.now() - this.session.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
        this.destroySession('NETWORK_LOST');
      }
    }, 30_000).unref();
  }

  subscribeHost(fn: () => void): () => void {
    this.hostListeners.add(fn);
    return () => this.hostListeners.delete(fn);
  }

  private notifyHost(): void {
    for (const fn of this.hostListeners) {
      try {
        fn();
      } catch {
        // Ignore closed listeners
      }
    }
  }

  private recordSignal(
    direction: 'browser_to_phone' | 'phone_to_browser',
    kind: string,
    callId: string,
    detail: string,
    rewrittenFrom?: string,
    rewrittenTo?: string,
  ): void {
    const entry: HostSignalRecord = {
      id: this.signalCounter++,
      at: formatTime(),
      direction,
      kind,
      callId,
      detail,
    };
    if (rewrittenFrom) entry.rewrittenFrom = rewrittenFrom;
    if (rewrittenTo) entry.rewrittenTo = rewrittenTo;
    this.recentSignals.unshift(entry);
    if (this.recentSignals.length > 40) {
      this.recentSignals.pop();
    }
    this.notifyHost();
  }

  private clearCallTimers(): void {
    if (this.ringTimer) {
      clearTimeout(this.ringTimer);
      this.ringTimer = null;
    }
    if (this.offerTimer) {
      clearTimeout(this.offerTimer);
      this.offerTimer = null;
    }
    if (this.iceTimer) {
      clearTimeout(this.iceTimer);
      this.iceTimer = null;
    }
  }

  getAllPeersForClient(): PeerInfo[] {
    return [
      { ...this.selfDevice },
      ...this.peers.map((p) => ({ ...p })),
    ];
  }

  findPeer(peerId: string): PeerInfo | undefined {
    if (peerId === this.selfDevice.id) return this.selfDevice;
    return this.peers.find((p) => p.id === peerId);
  }

  pushEvent(event: NewWebEvent): void {
    const s = this.session;
    if (!s) return;
    const numbered = { ...event, seq: s.nextSeq++ } as WebEvent;
    s.events.push(numbered);
    if (s.events.length > MAX_EVENT_QUEUE) {
      s.events.shift();
    }
    const waiters = s.waiters.splice(0, s.waiters.length);
    for (const w of waiters) {
      clearTimeout(w.timer);
      const batch = s.events.filter((ev) => ev.seq > w.after);
      w.resolve(batch);
    }
    this.notifyHost();
  }

  pushPeersEvent(): void {
    this.pushEvent({ type: 'peers', peers: this.getAllPeersForClient() });
    this.notifyHost();
  }

  createSession(name: string): { ok: true; token: string; sessionId: string } | { ok: false; code: ErrorCode } {
    if (!this.serverEnabled) {
      return { ok: false, code: 'unsupported' };
    }
    // Check idle timeout before refusing
    if (this.session && Date.now() - this.session.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
      this.destroySession('NETWORK_LOST');
    }
    if (this.session) {
      return { ok: false, code: 'busy' };
    }
    const token = crypto.randomBytes(24).toString('base64url');
    const sessionId = `web:${crypto.randomUUID()}`;
    const now = Date.now();
    this.session = {
      token,
      sessionId,
      name,
      connectedAt: now,
      lastActivityAt: now,
      events: [],
      nextSeq: 1,
      waiters: [],
    };
    this.recordSignal('browser_to_phone', 'hello', '-', `جلسة جديدة باسم «${name}»`);
    this.notifyHost();
    return { ok: true, token, sessionId };
  }

  validateToken(token: string | undefined): ActiveSession | null {
    if (!this.serverEnabled || !this.session || !token) return null;
    const a = Buffer.from(token);
    const b = Buffer.from(this.session.token);
    if (a.length !== b.length) return null;
    if (!crypto.timingSafeEqual(a, b)) return null;
    this.session.lastActivityAt = Date.now();
    return this.session;
  }

  destroySession(reason: EndReason = 'HANGUP_LOCAL'): void {
    if (this.activeCall) {
      this.endCall(this.activeCall.callId, reason, 'phone_to_browser');
    }
    const s = this.session;
    if (s) {
      for (const w of s.waiters.splice(0, s.waiters.length)) {
        clearTimeout(w.timer);
        w.resolve([]);
      }
      this.session = null;
    }
    this.notifyHost();
  }

  waitForEvents(session: ActiveSession, after: number): Promise<WebEvent[]> {
    const existing = session.events.filter((ev) => ev.seq > after);
    if (existing.length > 0) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = session.waiters.indexOf(waiter);
        if (idx >= 0) session.waiters.splice(idx, 1);
        resolve([]);
      }, LONG_POLL_TIMEOUT_MS);

      const waiter: LongPollWaiter = { after, timer, resolve };
      session.waiters.push(waiter);
    });
  }

  startCall(peerId: string): { ok: true; callId: string } | { ok: false; status: number; code: ErrorCode } {
    if (!this.session) return { ok: false, status: 401, code: 'session' };
    if (this.activeCall) return { ok: false, status: 409, code: 'busy' };

    const target = this.findPeer(peerId);
    if (!target || !target.online) {
      return { ok: false, status: 404, code: 'badpeer' };
    }
    if (target.busy) {
      const tempCallId = crypto.randomUUID();
      this.pushEvent({ type: 'declined', callId: tempCallId, reason: 'BUSY' });
      this.pushEvent({ type: 'ended', callId: tempCallId, reason: 'BUSY' });
      this.recordSignal('phone_to_browser', 'reject', tempCallId, `${target.name} مشغول`);
      return { ok: true, callId: tempCallId };
    }

    const callId = crypto.randomUUID();
    const origin: CallOrigin = target.isSelf ? 'WEB_DIRECT' : 'WEB_BRIDGED';

    this.activeCall = {
      callId,
      origin,
      state: 'Incoming',
      peerId: target.id,
      peerName: target.name,
      callerId: this.session.sessionId,
      callerName: this.session.name,
      startedAt: Date.now(),
      pendingIceCandidates: [],
      offerReceived: false,
    };

    this.recordSignal(
      'browser_to_phone',
      'invite',
      callId,
      origin === 'WEB_DIRECT'
        ? `مكالمة مباشرة إلى ${target.name}`
        : `مكالمة موجّهة (TCP :47821) إلى ${target.name}`,
    );

    // Emit ringing event for bridged or direct call
    this.pushEvent({ type: 'ringing', callId });

    // 45s ring timeout (Spec §7.3)
    this.ringTimer = setTimeout(() => {
      if (this.activeCall && this.activeCall.callId === callId && this.activeCall.state === 'Incoming') {
        this.endCall(callId, 'NO_ANSWER', 'phone_to_browser');
      }
    }, RING_TIMEOUT_MS);

    this.notifyHost();
    return { ok: true, callId };
  }

  acceptCall(callId: string): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    if (this.activeCall.state !== 'Incoming') return false;
    if (this.ringTimer) {
      clearTimeout(this.ringTimer);
      this.ringTimer = null;
    }
    this.activeCall.state = 'Connecting';
    this.activeCall.acceptedAt = Date.now();
    this.pushEvent({ type: 'accepted', callId });
    this.recordSignal('phone_to_browser', 'accept', callId, 'تم الرد من التليفون');

    // 8s offer timeout after accept if no offer received yet (Spec §7.3)
    if (!this.activeCall.offerReceived) {
      this.offerTimer = setTimeout(() => {
        if (this.activeCall && this.activeCall.callId === callId && !this.activeCall.offerReceived) {
          this.endCall(callId, 'CONNECT_FAILED', 'phone_to_browser');
        }
      }, OFFER_WAIT_TIMEOUT_MS);
    }

    // 15s ICE connect timeout (Spec §7.3)
    this.iceTimer = setTimeout(() => {
      if (this.activeCall && this.activeCall.callId === callId && this.activeCall.state === 'Connecting') {
        this.endCall(callId, 'NETWORK_LOST', 'phone_to_browser');
      }
    }, ICE_CONNECT_TIMEOUT_MS);

    this.notifyHost();
    return true;
  }

  declineCall(callId: string, reason: 'DECLINED' | 'BUSY' = 'DECLINED'): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    this.clearCallTimers();
    this.pushEvent({ type: 'declined', callId, reason });
    this.pushEvent({ type: 'ended', callId, reason });
    this.recordSignal('phone_to_browser', 'reject', callId, reason === 'BUSY' ? 'رفض (مشغول)' : 'رفض المكالمة');
    this.activeCall = null;
    this.notifyHost();
    return true;
  }

  endCall(
    callId: string,
    reason: EndReason,
    direction: 'browser_to_phone' | 'phone_to_browser',
  ): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    this.clearCallTimers();
    this.pushEvent({ type: 'ended', callId, reason });
    this.recordSignal(direction, 'bye', callId, `إنهاء المكالمة (${reason})`);
    this.activeCall = null;
    this.notifyHost();
    return true;
  }

  receiveBrowserOffer(callId: string, sdp: string): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    this.activeCall.pendingOfferSdp = sdp;
    this.activeCall.offerReceived = true;
    if (this.offerTimer) {
      clearTimeout(this.offerTimer);
      this.offerTimer = null;
    }
    this.recordSignal(
      'browser_to_phone',
      'offer',
      callId,
      `SDP offer (${sdp.length} بايت${this.activeCall.origin === 'WEB_BRIDGED' ? ' — تمرير لـ TCP :47821' : ''})`,
    );
    this.notifyHost();
    return true;
  }

  receiveBrowserIce(callId: string, rawCandidate: IceCandidatePayload, remoteIp: string): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    const { candidate, rewrittenFrom } = rewriteCandidate(rawCandidate.candidate, remoteIp);
    const cleaned: IceCandidatePayload = {
      candidate,
      sdpMid: rawCandidate.sdpMid ?? null,
      sdpMLineIndex: rawCandidate.sdpMLineIndex ?? null,
    };
    this.activeCall.pendingIceCandidates.push(cleaned);
    this.recordSignal(
      'browser_to_phone',
      'ice',
      callId,
      rewrittenFrom ? 'تم تحويل عنوان mDNS .local لعنوان الشبكة' : 'ICE host candidate',
      rewrittenFrom,
      rewrittenFrom ? remoteIp : undefined,
    );
    this.notifyHost();
    return true;
  }

  sendPhoneAnswer(callId: string, sdp: string): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    this.pushEvent({ type: 'answer', callId, sdp });
    this.recordSignal('phone_to_browser', 'answer', callId, `SDP answer (${sdp.length} بايت)`);
    return true;
  }

  sendPhoneIce(callId: string, candidate: IceCandidatePayload): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    this.pushEvent({ type: 'ice', callId, candidate });
    this.recordSignal('phone_to_browser', 'ice', callId, 'ICE host candidate من الهاتف');
    return true;
  }

  markConnected(callId: string): boolean {
    if (!this.activeCall || this.activeCall.callId !== callId) return false;
    if (this.iceTimer) {
      clearTimeout(this.iceTimer);
      this.iceTimer = null;
    }
    if (this.activeCall.state !== 'Active') {
      this.activeCall.state = 'Active';
      this.activeCall.connectedAt = Date.now();
      this.pushEvent({ type: 'connected', callId });
      this.recordSignal('phone_to_browser', 'connected', callId, 'اتصال SRTP مباشر نشط');
      this.notifyHost();
    }
    return true;
  }

  getSnapshot(): HostSnapshot {
    return {
      serverEnabled: this.serverEnabled,
      lanIp: this.lanIp,
      port: WEB_HTTPS_PORT,
      url: `https://${this.lanIp}:${WEB_HTTPS_PORT}`,
      self: { ...this.selfDevice },
      peers: this.peers.map((p) => ({ ...p })),
      session: this.session
        ? {
            active: true,
            sessionId: this.session.sessionId,
            name: this.session.name,
            connectedAt: this.session.connectedAt,
            lastActivityAt: this.session.lastActivityAt,
            queuedEvents: this.session.events.length,
          }
        : null,
      activeCall: this.activeCall
        ? {
            ...this.activeCall,
            pendingIceCandidates: [...this.activeCall.pendingIceCandidates],
          }
        : null,
      recentSignals: [...this.recentSignals],
      certInfo: {
        commonName: 'CN=Intercom Local',
        san: [`IP:${this.lanIp}`, 'DNS:intercom.local', 'DNS:localhost'],
        keyType: 'EC P-256 · SHA256withECDSA',
        validDays: 397,
        eku: 'serverAuth',
        basicConstraints: 'critical, CA:FALSE',
      },
    };
  }
}

const gateway = new IntercomGateway();

// ---------------------------------------------------------------------------
// Safe Artifact Inspection & Offline Audit (Spec §4.3, §10.1, §12.3)
// ---------------------------------------------------------------------------
const ARTIFACT_ROOTS = [
  'web',
  'app/src/main/assets/web',
  'app/src/main/java/com/ziad/intercom/web',
];

function listFilesSafe(relRoot: string): string[] {
  const base = path.resolve(ROOT_DIR, relRoot);
  if (!base.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(base)) return [];
  const results: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        results.push(path.relative(ROOT_DIR, full).split(path.sep).join('/'));
      }
    }
  };
  walk(base);
  return results.sort();
}

function sha256OfFile(relPath: string): string | null {
  const full = path.resolve(ROOT_DIR, relPath);
  if (!full.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(full)) return null;
  const buf = fs.readFileSync(full);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isAllowedArtifactPath(relPath: string): boolean {
  const normalized = path.posix.normalize(relPath).replace(/^\/+/, '');
  return ARTIFACT_ROOTS.some(
    (root) => normalized === root || normalized.startsWith(root + '/'),
  );
}

// ---------------------------------------------------------------------------
// Express App Setup
// ---------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');

// Global security headers (same-origin, no CORS headers anywhere per §6.1 & §6.3)
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// Reject Transfer-Encoding: chunked on /api/* (Spec §6.4, §13 #22)
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const te = req.headers['transfer-encoding'];
  if (typeof te === 'string' && te.toLowerCase().includes('chunked')) {
    res.status(411).json({ error: 'badrequest' });
    return;
  }
  next();
});

app.use(express.json({ limit: MAX_REQUEST_BODY_BYTES }));

// Handle JSON parse / body limit errors cleanly
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: 'badrequest' });
    return;
  }
  next(err);
});

function send204(res: Response): void {
  res.status(204);
  res.removeHeader('Content-Length');
  res.end();
}

function requireSession(req: Request, res: Response): ActiveSession | null {
  if (!gateway.serverEnabled) {
    res.status(503).json({ error: 'unsupported' });
    return null;
  }
  const tokenHeader = req.header('X-Session');
  const session = gateway.validateToken(tokenHeader);
  if (!session) {
    res.status(401).json({ error: 'session' });
    return null;
  }
  return session;
}

// ---------------------------------------------------------------------------
// Spec §6.1 Public Web Client API (/api/*)
// ---------------------------------------------------------------------------
app.post('/api/hello', (req: Request, res: Response) => {
  if (!gateway.serverEnabled) {
    res.status(503).json({ error: 'unsupported' });
    return;
  }
  if (!isPlainObject(req.body)) {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const rawName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const name = rawName.slice(0, 60);
  if (!name) {
    res.status(400).json({ error: 'badrequest' });
    return;
  }

  const created = gateway.createSession(name);
  if (!created.ok) {
    res.status(409).json({ error: created.code });
    return;
  }
  res.status(200).json({
    token: created.token,
    sessionId: created.sessionId,
    self: { ...gateway.selfDevice },
    peers: gateway.getAllPeersForClient(),
  });
});

app.get('/api/peers', (req: Request, res: Response) => {
  if (!requireSession(req, res)) return;
  res.status(200).json({
    self: { ...gateway.selfDevice },
    peers: gateway.getAllPeersForClient(),
  });
});

app.post('/api/call', (req: Request, res: Response) => {
  if (!requireSession(req, res)) return;
  if (!isPlainObject(req.body) || typeof req.body.peerId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const peerId = req.body.peerId.trim();
  const started = gateway.startCall(peerId);
  if (!started.ok) {
    res.status(started.status).json({ error: started.code });
    return;
  }
  res.status(200).json({ callId: started.callId });
});

app.post('/api/answer', (req: Request, res: Response) => {
  if (!requireSession(req, res)) return;
  // Reserved per Spec §6.1 (unused in v1)
  send204(res);
});

app.post('/api/decline', (req: Request, res: Response) => {
  if (!requireSession(req, res)) return;
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.declineCall(req.body.callId.trim(), 'DECLINED');
  send204(res);
});

app.post('/api/hangup', (req: Request, res: Response) => {
  if (!requireSession(req, res)) return;
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.endCall(req.body.callId.trim(), 'HANGUP_LOCAL', 'browser_to_phone');
  send204(res);
});

app.post('/api/signal', (req: Request, res: Response) => {
  if (!requireSession(req, res)) return;
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string' || typeof req.body.kind !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const callId = req.body.callId.trim();
  const kind = req.body.kind;

  if (kind === 'offer') {
    if (typeof req.body.sdp !== 'string' || req.body.sdp.length === 0) {
      res.status(400).json({ error: 'badrequest' });
      return;
    }
    if (!gateway.receiveBrowserOffer(callId, req.body.sdp)) {
      res.status(404).json({ error: 'nocall' });
      return;
    }
    send204(res);
    return;
  }

  if (kind === 'ice') {
    if (!isPlainObject(req.body.candidate) || typeof req.body.candidate.candidate !== 'string') {
      res.status(400).json({ error: 'badrequest' });
      return;
    }
    const payload: IceCandidatePayload = {
      candidate: req.body.candidate.candidate,
      sdpMid: typeof req.body.candidate.sdpMid === 'string' ? req.body.candidate.sdpMid : null,
      sdpMLineIndex:
        typeof req.body.candidate.sdpMLineIndex === 'number'
          ? req.body.candidate.sdpMLineIndex
          : null,
    };
    if (!gateway.receiveBrowserIce(callId, payload, getClientIp(req))) {
      res.status(404).json({ error: 'nocall' });
      return;
    }
    send204(res);
    return;
  }

  res.status(400).json({ error: 'badrequest' });
});

app.get('/api/events', async (req: Request, res: Response) => {
  const session = requireSession(req, res);
  if (!session) return;
  const afterRaw = typeof req.query.after === 'string' ? Number.parseInt(req.query.after, 10) : 0;
  const after = Number.isFinite(afterRaw) && afterRaw >= 0 ? afterRaw : 0;

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  const events = await gateway.waitForEvents(session, after);
  if (closed || res.writableEnded) return;
  if (events.length === 0) {
    send204(res);
    return;
  }
  res.status(200).json(events);
});

// Explicit logout when user clicks change name / exit session
app.post('/api/bye-session', (req: Request, res: Response) => {
  const session = requireSession(req, res);
  if (!session) return;
  gateway.destroySession('HANGUP_LOCAL');
  send204(res);
});

// ---------------------------------------------------------------------------
// Phone Host Companion Control API (/api/host/*) — powers the "التليفون" tab
// ---------------------------------------------------------------------------
app.get('/api/host/state', (_req: Request, res: Response) => {
  res.status(200).json(gateway.getSnapshot());
});

app.get('/api/host/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendState = () => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(gateway.getSnapshot())}\n\n`);
  };

  sendState();
  const unsubscribe = gateway.subscribeHost(sendState);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

app.post('/api/host/toggle-server', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.enabled !== 'boolean') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.serverEnabled = req.body.enabled;
  if (!gateway.serverEnabled) {
    gateway.destroySession('NETWORK_LOST');
  }
  res.status(200).json(gateway.getSnapshot());
});

app.post('/api/host/kill-session', (_req: Request, res: Response) => {
  gateway.destroySession('HANGUP_REMOTE');
  res.status(200).json(gateway.getSnapshot());
});

app.post('/api/host/accept', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.acceptCall(req.body.callId);
  res.status(200).json(gateway.getSnapshot());
});

app.post('/api/host/decline', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const reason = req.body.reason === 'BUSY' ? 'BUSY' : 'DECLINED';
  gateway.declineCall(req.body.callId, reason);
  res.status(200).json(gateway.getSnapshot());
});

app.post('/api/host/hangup', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.endCall(req.body.callId, 'HANGUP_REMOTE', 'phone_to_browser');
  res.status(200).json(gateway.getSnapshot());
});

app.post('/api/host/answer', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string' || typeof req.body.sdp !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.sendPhoneAnswer(req.body.callId, req.body.sdp);
  send204(res);
});

app.post('/api/host/ice', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string' || !isPlainObject(req.body.candidate)) {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const cand = req.body.candidate;
  if (typeof cand.candidate !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.sendPhoneIce(req.body.callId, {
    candidate: cand.candidate,
    sdpMid: typeof cand.sdpMid === 'string' ? cand.sdpMid : null,
    sdpMLineIndex: typeof cand.sdpMLineIndex === 'number' ? cand.sdpMLineIndex : null,
  });
  send204(res);
});

app.post('/api/host/connected', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.callId !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  gateway.markConnected(req.body.callId);
  send204(res);
});

app.post('/api/host/peers', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.action !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const { action } = req.body;
  if (action === 'toggle-online' && typeof req.body.peerId === 'string') {
    const p = gateway.peers.find((x) => x.id === req.body.peerId);
    if (p) {
      p.online = !p.online;
      if (!p.online) p.busy = false;
      gateway.pushPeersEvent();
    }
  } else if (action === 'toggle-busy' && typeof req.body.peerId === 'string') {
    const p = gateway.findPeer(req.body.peerId);
    if (p && p.online) {
      p.busy = !p.busy;
      gateway.pushPeersEvent();
    }
  } else if (action === 'add' && typeof req.body.name === 'string') {
    const name = req.body.name.trim().slice(0, 40);
    if (name) {
      gateway.peers.push({
        id: `device-${crypto.randomUUID().slice(0, 8)}`,
        name,
        online: true,
        busy: false,
      });
      gateway.pushPeersEvent();
    }
  } else if (action === 'remove' && typeof req.body.peerId === 'string') {
    gateway.peers = gateway.peers.filter((x) => x.id !== req.body.peerId);
    gateway.pushPeersEvent();
  }
  res.status(200).json(gateway.getSnapshot());
});

// Test endpoint to simulate rewriting a .local mDNS ICE candidate (Spec §8.4)
app.post('/api/host/test-rewrite', (req: Request, res: Response) => {
  if (!isPlainObject(req.body) || typeof req.body.candidate !== 'string') {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const remoteIp =
    typeof req.body.remoteIp === 'string' && req.body.remoteIp.trim()
      ? req.body.remoteIp.trim()
      : getClientIp(req);
  const result = rewriteCandidate(req.body.candidate, remoteIp);
  res.status(200).json(result);
});

// ---------------------------------------------------------------------------
// Project Spec Deliverables & Byte-Identity Check (/api/artifacts)
// ---------------------------------------------------------------------------
app.get('/api/artifacts', (_req: Request, res: Response) => {
  const webFiles = listFilesSafe('web');
  const assetFiles = listFilesSafe('app/src/main/assets/web');
  const kotlinFiles = listFilesSafe('app/src/main/java/com/ziad/intercom/web');

  const compareNames = ['index.html', 'app.js', 'app.css'];
  const parity = compareNames.map((name) => {
    const distPath = `web/dist/${name}`;
    const assetPath = `app/src/main/assets/web/${name}`;
    const distHash = sha256OfFile(distPath);
    const assetHash = sha256OfFile(assetPath);
    return {
      file: name,
      distHash: distHash ? distHash.slice(0, 12) : null,
      assetHash: assetHash ? assetHash.slice(0, 12) : null,
      identical: Boolean(distHash && assetHash && distHash === assetHash),
    };
  });

  // Offline audit matching Spec §12.3 #4 on shipped assets
  const forbiddenChecks: { label: string; regex: RegExp }[] = [
    { label: 'http://', regex: /http:\/\//gi },
    { label: 'https://', regex: /https:\/\//gi },
    { label: '.com', regex: /\.com\b/gi },
    { label: '.net', regex: /\.net\b/gi },
    { label: 'stun:', regex: /stun:/gi },
    { label: 'turn:', regex: /turn:/gi },
  ];
  const auditHits: { file: string; pattern: string; count: number }[] = [];
  for (const name of compareNames) {
    const full = path.resolve(ROOT_DIR, 'app/src/main/assets/web', name);
    if (!full.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    for (const check of forbiddenChecks) {
      const matches = content.match(check.regex);
      if (matches && matches.length > 0) {
        auditHits.push({ file: name, pattern: check.label, count: matches.length });
      }
    }
  }

  res.status(200).json({
    webFiles,
    assetFiles,
    kotlinFiles,
    parity,
    auditHits,
  });
});

app.get('/api/artifacts/file', (req: Request, res: Response) => {
  const requested = typeof req.query.path === 'string' ? req.query.path : '';
  if (!requested || !isAllowedArtifactPath(requested)) {
    res.status(400).json({ error: 'badrequest' });
    return;
  }
  const full = path.resolve(ROOT_DIR, requested);
  if (!full.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.status(404).json({ error: 'nocall' });
    return;
  }
  const content = fs.readFileSync(full, 'utf8');
  res.status(200).json({
    path: requested,
    bytes: Buffer.byteLength(content, 'utf8'),
    sha256: crypto.createHash('sha256').update(content).digest('hex').slice(0, 16),
    content,
  });
});

// Serve the standalone compiled zero-framework web client from /standalone/
app.get('/standalone/:file?', (req: Request, res: Response) => {
  const fileName = req.params.file || 'index.html';
  const allow: Record<string, string> = {
    'index.html': 'text/html; charset=utf-8',
    'app.js': 'text/javascript; charset=utf-8',
    'app.css': 'text/css; charset=utf-8',
  };
  const contentType = allow[fileName];
  if (!contentType) {
    res.status(404).send('Not found');
    return;
  }
  const full = path.resolve(ROOT_DIR, 'web/dist', fileName);
  if (!full.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(full)) {
    res.status(404).send('Not built');
    return;
  }
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; font-src 'self'; base-uri 'none'; form-action 'none';",
  );
  res.sendFile(full);
});

// ---------------------------------------------------------------------------
// Vite Dev Middleware or Production Static Dist
// ---------------------------------------------------------------------------
async function bootstrap() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Intercom server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
