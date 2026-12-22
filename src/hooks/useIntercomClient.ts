import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AR,
  endReasonToArabic,
  errorCodeToArabic,
  type EndReason,
  type ErrorCode,
  type HelloResponse,
  type IceCandidatePayload,
  type PeerInfo,
  type QualityLevel,
  type WebEvent,
} from '../shared/protocol';

export type ClientScreen = 'name' | 'peers' | 'call' | 'disconnected' | 'busy';
export type CallPhase = 'idle' | 'ringing' | 'connecting' | 'active' | 'ended';

export interface LiveStats {
  rttMs: number | null;
  jitterMs: number | null;
  lossPct: number;
  codec: string | null;
  candidateType: string | null;
}

export function useIntercomClient(remoteAudioRef: React.RefObject<HTMLAudioElement | null>) {
  const [screen, setScreen] = useState<ClientScreen>('name');
  const [displayName, setDisplayName] = useState('لابتوب زياد');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [activePeer, setActivePeer] = useState<PeerInfo | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [statusText, setStatusText] = useState('');
  const [muted, setMuted] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [quality, setQuality] = useState<QualityLevel>('GOOD');
  const [showMoveCloser, setShowMoveCloser] = useState(false);
  const [tapToHear, setTapToHear] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [liveStats, setLiveStats] = useState<LiveStats>({
    rttMs: null,
    jitterMs: null,
    lossPct: 0,
    codec: null,
    candidateType: null,
  });
  const [micModeNote, setMicModeNote] = useState<string | null>(null);
  const [showSecureNote, setShowSecureNote] = useState(() => {
    try {
      return sessionStorage.getItem('intercom_secure_hint_seen') !== '1';
    } catch {
      return true;
    }
  });

  const noMedia =
    typeof window !== 'undefined' && (!window.isSecureContext || !navigator.mediaDevices);

  const tokenRef = useRef<string | null>(null);
  const lastSeqRef = useRef(0);
  const callIdRef = useRef<string | null>(null);
  const phaseRef = useRef<CallPhase>('idle');
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<IceCandidatePayload[]>([]);
  const pollAbortRef = useRef<AbortController | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const statsTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const poorSinceRef = useRef<number | null>(null);
  const prevLostRef = useRef(0);
  const prevRecvRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    callIdRef.current = callId;
  }, [callId]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const stopTimers = useCallback(() => {
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (statsTimerRef.current !== null) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  const teardownMedia = useCallback(() => {
    stopTimers();
    const pc = pcRef.current;
    if (pc) {
      pc.getSenders().forEach((s) => s.track?.stop());
      pc.getReceivers().forEach((r) => r.track?.stop());
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    pendingIceRef.current = [];
    poorSinceRef.current = null;
    prevLostRef.current = 0;
    prevRecvRef.current = 0;
    setMuted(false);
    setTapToHear(false);
    setShowMoveCloser(false);
    setMicModeNote(null);
    setLiveStats({
      rttMs: null,
      jitterMs: null,
      lossPct: 0,
      codec: null,
      candidateType: null,
    });
  }, [remoteAudioRef, stopTimers]);

  const sampleStats = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || phaseRef.current !== 'active') return;
    try {
      const stats = await pc.getStats();
      let lost = 0;
      let recv = 0;
      let jitterMs: number | null = null;
      let rttMs: number | null = null;
      let codecId: string | null = null;
      let codec: string | null = null;
      let candidateType: string | null = null;
      const codecs = new Map<string, string>();
      const localCands = new Map<string, string>();

      stats.forEach((report) => {
        if (report.type === 'codec' && typeof report.mimeType === 'string') {
          codecs.set(report.id, report.mimeType);
        } else if (report.type === 'local-candidate' && typeof report.candidateType === 'string') {
          localCands.set(report.id, report.candidateType);
        } else if (report.type === 'inbound-rtp' && report.kind === 'audio') {
          lost = Number(report.packetsLost ?? 0);
          recv = Number(report.packetsReceived ?? 0);
          if (typeof report.jitter === 'number') {
            jitterMs = Math.round(report.jitter * 1000 * 10) / 10;
          }
          if (typeof report.codecId === 'string') codecId = report.codecId;
        } else if (report.type === 'candidate-pair' && report.nominated) {
          if (typeof report.currentRoundTripTime === 'number') {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
          if (typeof report.localCandidateId === 'string') {
            candidateType = localCands.get(report.localCandidateId) ?? null;
          }
        }
      });

      if (codecId && codecs.has(codecId)) {
        codec = codecs.get(codecId) ?? null;
      }

      const dLost = Math.max(0, lost - prevLostRef.current);
      const dRecv = Math.max(0, recv - prevRecvRef.current);
      prevLostRef.current = lost;
      prevRecvRef.current = recv;

      const total = dLost + dRecv;
      const lossPct = total > 0 ? Math.round((dLost / total) * 1000) / 10 : 0;
      const rttVal = rttMs ?? 0;

      let level: QualityLevel = 'GOOD';
      if (lossPct < 1 && rttVal < 80) level = 'GOOD';
      else if (lossPct < 5 || rttVal < 200) level = 'FAIR';
      else level = 'POOR';

      setQuality(level);
      if (level === 'POOR') {
        if (poorSinceRef.current === null) poorSinceRef.current = Date.now();
        setShowMoveCloser(Date.now() - poorSinceRef.current >= 10_000);
      } else {
        poorSinceRef.current = null;
        setShowMoveCloser(false);
      }
      setLiveStats({ rttMs, jitterMs, lossPct, codec, candidateType });
    } catch {
      // Ignore stats error on teardown
    }
  }, []);

  const startActiveTimers = useCallback(() => {
    if (durationTimerRef.current === null) {
      setDurationSec(0);
      durationTimerRef.current = window.setInterval(() => {
        setDurationSec((s) => s + 1);
      }, 1000);
    }
    if (statsTimerRef.current === null) {
      statsTimerRef.current = window.setInterval(() => {
        void sampleStats();
      }, 2000);
    }
  }, [sampleStats]);

  const finishCall = useCallback(
    (msg: string) => {
      teardownMedia();
      setPhase('ended');
      setStatusText(msg);
      setCallId(null);
      callIdRef.current = null;
      resetTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setScreen((prev) => (prev === 'call' ? 'peers' : prev));
          setActivePeer(null);
          setPhase('idle');
          setStatusText('');
        }
      }, 2400);
    },
    [teardownMedia],
  );

  const apiPost = useCallback(
    (path: string, body: Record<string, unknown>, includeToken = true) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (includeToken && tokenRef.current) {
        headers['X-Session'] = tokenRef.current;
      }
      return fetch(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        cache: 'no-store',
      });
    },
    [],
  );

  const handleEvents = useCallback(
    async (events: WebEvent[]) => {
      for (const ev of events) {
        if (ev.seq > lastSeqRef.current) lastSeqRef.current = ev.seq;

        if (ev.type === 'peers') {
          setPeers(ev.peers);
          continue;
        }
        if (ev.type === 'ringing' && ev.callId === callIdRef.current) {
          setPhase('ringing');
          setStatusText(AR.web_calling);
          continue;
        }
        if (ev.type === 'accepted' && ev.callId === callIdRef.current) {
          setPhase('connecting');
          setStatusText('جاري التوصيل…');
          continue;
        }
        if (ev.type === 'declined' && ev.callId === callIdRef.current) {
          finishCall(endReasonToArabic(ev.reason));
          continue;
        }
        if (ev.type === 'answer' && ev.callId === callIdRef.current && pcRef.current) {
          try {
            await pcRef.current.setRemoteDescription({ type: 'answer', sdp: ev.sdp });
            const buffered = pendingIceRef.current.splice(0, pendingIceRef.current.length);
            for (const c of buffered) {
              await pcRef.current
                .addIceCandidate({
                  candidate: c.candidate,
                  sdpMid: c.sdpMid ?? null,
                  sdpMLineIndex: c.sdpMLineIndex ?? null,
                })
                .catch(() => undefined);
            }
          } catch {
            finishCall(AR.web_connect_failed);
          }
          continue;
        }
        if (ev.type === 'ice' && ev.callId === callIdRef.current && pcRef.current) {
          if (pcRef.current.remoteDescription) {
            await pcRef.current
              .addIceCandidate({
                candidate: ev.candidate.candidate,
                sdpMid: ev.candidate.sdpMid ?? null,
                sdpMLineIndex: ev.candidate.sdpMLineIndex ?? null,
              })
              .catch(() => undefined);
          } else {
            pendingIceRef.current.push(ev.candidate);
          }
          continue;
        }
        if (ev.type === 'connected' && ev.callId === callIdRef.current) {
          setPhase('active');
          setStatusText(AR.web_in_call);
          startActiveTimers();
          continue;
        }
        if (ev.type === 'ended' && ev.callId === callIdRef.current) {
          finishCall(endReasonToArabic(ev.reason as EndReason));
          continue;
        }
        if (ev.type === 'error') {
          setErrorText(errorCodeToArabic(ev.code as ErrorCode));
        }
      }
    },
    [finishCall, startActiveTimers],
  );

  const startPollLoop = useCallback(async () => {
    if (pollAbortRef.current) pollAbortRef.current.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    let failures = 0;

    while (mountedRef.current && !controller.signal.aborted && tokenRef.current) {
      try {
        const res = await fetch(`/api/events?after=${lastSeqRef.current}`, {
          method: 'GET',
          headers: { 'X-Session': tokenRef.current },
          cache: 'no-store',
          signal: controller.signal,
        });

        if (res.status === 401) {
          teardownMedia();
          tokenRef.current = null;
          setSessionId(null);
          setScreen('disconnected');
          setErrorText(AR.web_session_dead);
          return;
        }
        if (res.status === 204) {
          failures = 0;
          continue;
        }
        if (!res.ok) throw new Error('poll_failed');

        failures = 0;
        const batch = (await res.json()) as WebEvent[];
        await handleEvents(batch);
      } catch {
        if (controller.signal.aborted || !mountedRef.current) return;
        failures += 1;
        if (failures >= 3) {
          teardownMedia();
          setScreen('disconnected');
          setErrorText(AR.web_session_dead);
          return;
        }
        const delays = [500, 1000, 2000];
        await new Promise((r) => window.setTimeout(r, delays[failures - 1] ?? 2000));
      }
    }
  }, [handleEvents, teardownMedia]);

  const enterSession = useCallback(async () => {
    const clean = displayName.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      const res = await apiPost('/api/hello', { name: clean }, false);
      if (res.status === 409) {
        setScreen('busy');
        return;
      }
      if (!res.ok) {
        setErrorText(AR.web_generic_err);
        return;
      }
      const data = (await res.json()) as HelloResponse;
      tokenRef.current = data.token;
      lastSeqRef.current = 0;
      setSessionId(data.sessionId);
      setPeers(data.peers);
      setScreen('peers');
      void startPollLoop();
    } catch {
      setErrorText(AR.web_session_dead);
    } finally {
      setSubmitting(false);
    }
  }, [apiPost, displayName, startPollLoop, submitting]);

  const leaveSession = useCallback(async () => {
    pollAbortRef.current?.abort();
    teardownMedia();
    if (tokenRef.current) {
      await apiPost('/api/bye-session', {}).catch(() => undefined);
    }
    tokenRef.current = null;
    setSessionId(null);
    setCallId(null);
    setActivePeer(null);
    setPhase('idle');
    setErrorText(null);
    setScreen('name');
  }, [apiPost, teardownMedia]);

  const startCall = useCallback(
    async (peer: PeerInfo) => {
      if (!tokenRef.current) return;
      if (noMedia) {
        setErrorText(AR.web_no_media);
        return;
      }
      setErrorText(null);
      setMicModeNote(null);

      // Gesture-start <audio> per Spec §8.6
      remoteAudioRef.current?.play().catch(() => undefined);

      // Acquire mic inside click handler per Spec §8.2
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
          video: false,
        });
      } catch {
        setErrorText(AR.web_mic_denied);
        return;
      }

      localStreamRef.current = stream;

      let newCallId: string;
      try {
        const res = await apiPost('/api/call', { peerId: peer.id });
        if (res.status === 409) {
          teardownMedia();
          setErrorText(AR.web_call_busy_err);
          return;
        }
        if (res.status === 401) {
          teardownMedia();
          tokenRef.current = null;
          setScreen('disconnected');
          setErrorText(AR.web_session_dead);
          return;
        }
        if (!res.ok) {
          teardownMedia();
          setErrorText(AR.web_connect_failed);
          return;
        }
        const data = (await res.json()) as { callId: string };
        newCallId = data.callId;
      } catch {
        teardownMedia();
        setErrorText(AR.web_session_dead);
        return;
      }

      setCallId(newCallId);
      callIdRef.current = newCallId;
      setActivePeer(peer);
      setPhase('ringing');
      setStatusText(AR.web_calling);
      setDurationSec(0);
      setScreen('call');

      const pc = new RTCPeerConnection({
        iceServers: [],
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
        iceCandidatePoolSize: 0,
      });
      pcRef.current = pc;

      for (const track of stream.getAudioTracks()) {
        pc.addTrack(track, stream);
      }
      pc.addTransceiver('audio', { direction: 'sendrecv' });

      pc.ontrack = async (event) => {
        const audio = remoteAudioRef.current;
        if (!audio) return;
        audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        try {
          await audio.play();
          setTapToHear(false);
        } catch {
          setTapToHear(true);
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate || !callIdRef.current) return;
        void apiPost('/api/signal', {
          callId: callIdRef.current,
          kind: 'ice',
          candidate: event.candidate.toJSON(),
        }).catch(() => undefined);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected' && phaseRef.current !== 'active') {
          setPhase('active');
          setStatusText(AR.web_in_call);
          startActiveTimers();
        } else if (pc.connectionState === 'failed') {
          finishCall(AR.web_network_lost);
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const sdp = pc.localDescription?.sdp ?? '';
        await apiPost('/api/signal', { callId: newCallId, kind: 'offer', sdp });
      } catch {
        finishCall(AR.web_connect_failed);
      }
    },
    [apiPost, finishCall, noMedia, remoteAudioRef, startActiveTimers, teardownMedia],
  );

  const hangup = useCallback(async () => {
    const cid = callIdRef.current;
    if (cid) {
      await apiPost('/api/hangup', { callId: cid }).catch(() => undefined);
    }
    finishCall(AR.web_ended);
  }, [apiPost, finishCall]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  const retryAudioPlay = useCallback(async () => {
    if (!remoteAudioRef.current) return;
    try {
      await remoteAudioRef.current.play();
      setTapToHear(false);
    } catch {
      setTapToHear(true);
    }
  }, [remoteAudioRef]);

  const dismissSecureNote = useCallback(() => {
    setShowSecureNote(false);
    try {
      sessionStorage.setItem('intercom_secure_hint_seen', '1');
    } catch {
      // Ignore storage error
    }
  }, []);

  const returnToPeers = useCallback(() => {
    stopTimers();
    setScreen('peers');
    setActivePeer(null);
    setPhase('idle');
    setStatusText('');
  }, [stopTimers]);

  const reconnect = useCallback(() => {
    setErrorText(null);
    setScreen('name');
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const onPageHide = () => {
      pollAbortRef.current?.abort();
      if (callIdRef.current && tokenRef.current) {
        try {
          void fetch('/api/hangup', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Session': tokenRef.current,
            },
            body: JSON.stringify({ callId: callIdRef.current }),
            keepalive: true,
          });
        } catch {
          // Ignore unload errors
        }
      }
      teardownMedia();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', onPageHide);
      pollAbortRef.current?.abort();
      teardownMedia();
    };
  }, [teardownMedia]);

  return {
    screen,
    displayName,
    setDisplayName,
    sessionId,
    peers,
    activePeer,
    callId,
    phase,
    statusText,
    muted,
    durationSec,
    quality,
    showMoveCloser,
    tapToHear,
    errorText,
    submitting,
    liveStats,
    micModeNote,
    showSecureNote,
    noMedia,
    enterSession,
    leaveSession,
    startCall,
    hangup,
    toggleMute,
    retryAudioPlay,
    dismissSecureNote,
    returnToPeers,
    reconnect,
  };
}
