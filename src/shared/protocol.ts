/**
 * Shared protocol constants, types, and Arabic strings matching
 * LAN-Intercom-Web-Client-Build-Spec.md §2.4, §6, §7, and Appendix A.
 */

export const PROTO_VERSION = 1;
export const SIGNALING_TCP_PORT = 47821;
export const DISCOVERY_BEACON_PORT = 47822;
export const WEB_HTTPS_PORT = 8443;
export const MAX_EVENT_QUEUE = 200;
export const LONG_POLL_TIMEOUT_MS = 25_000;
export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
export const SESSION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
export const RING_TIMEOUT_MS = 45_000;
export const OFFER_WAIT_TIMEOUT_MS = 8_000;
export const ICE_CONNECT_TIMEOUT_MS = 15_000;

export type CallState =
  | 'Idle'
  | 'Outgoing'
  | 'Incoming'
  | 'Connecting'
  | 'Active'
  | 'Ended';

export type EndReason =
  | 'HANGUP_LOCAL'
  | 'HANGUP_REMOTE'
  | 'DECLINED'
  | 'BUSY'
  | 'NO_ANSWER'
  | 'CONNECT_FAILED'
  | 'NETWORK_LOST'
  | 'ERROR';

export type CallOrigin = 'NATIVE' | 'WEB_DIRECT' | 'WEB_BRIDGED';

export type ErrorCode =
  | 'session'
  | 'busy'
  | 'nocall'
  | 'badpeer'
  | 'badrequest'
  | 'unsupported';

export type QualityLevel = 'GOOD' | 'FAIR' | 'POOR';

export interface PeerInfo {
  id: string;
  name: string;
  online: boolean;
  busy?: boolean;
  isSelf?: boolean;
}

export interface IceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface WebEventBase {
  seq: number;
  type:
    | 'peers'
    | 'ringing'
    | 'accepted'
    | 'declined'
    | 'answer'
    | 'ice'
    | 'connected'
    | 'ended'
    | 'error';
}

export type WebEvent =
  | (WebEventBase & { type: 'peers'; peers: PeerInfo[] })
  | (WebEventBase & { type: 'ringing'; callId: string })
  | (WebEventBase & { type: 'accepted'; callId: string })
  | (WebEventBase & { type: 'declined'; callId: string; reason: 'DECLINED' | 'BUSY' })
  | (WebEventBase & { type: 'answer'; callId: string; sdp: string })
  | (WebEventBase & { type: 'ice'; callId: string; candidate: IceCandidatePayload })
  | (WebEventBase & { type: 'connected'; callId: string })
  | (WebEventBase & { type: 'ended'; callId: string; reason: EndReason })
  | (WebEventBase & { type: 'error'; code: ErrorCode });

export interface HelloResponse {
  token: string;
  sessionId: string;
  self: PeerInfo;
  peers: PeerInfo[];
}

export interface PeersResponse {
  self: PeerInfo;
  peers: PeerInfo[];
}

export interface HostSignalRecord {
  id: number;
  at: string;
  direction: 'browser_to_phone' | 'phone_to_browser';
  kind: string;
  callId: string;
  detail: string;
  rewrittenFrom?: string;
  rewrittenTo?: string;
}

export interface HostActiveCall {
  callId: string;
  origin: CallOrigin;
  state: CallState;
  peerId: string;
  peerName: string;
  callerId: string;
  callerName: string;
  startedAt: number;
  acceptedAt?: number;
  connectedAt?: number;
  pendingOfferSdp?: string;
  pendingIceCandidates: IceCandidatePayload[];
  offerReceived: boolean;
}

export interface HostSnapshot {
  serverEnabled: boolean;
  lanIp: string;
  port: number;
  url: string;
  self: PeerInfo;
  peers: PeerInfo[];
  session: {
    active: boolean;
    sessionId: string;
    name: string;
    connectedAt: number;
    lastActivityAt: number;
    queuedEvents: number;
  } | null;
  activeCall: HostActiveCall | null;
  recentSignals: HostSignalRecord[];
  certInfo: {
    commonName: string;
    san: string[];
    keyType: string;
    validDays: number;
    eku: string;
    basicConstraints: string;
  };
}

/**
 * Exact Appendix A Arabic strings (no raw English codes exposed to users).
 */
export const AR = {
  web_title: 'إنتركم',
  web_name_label: 'اسمك إيه؟',
  web_name_hint: 'الاسم ده اللي هيظهر على التليفون',
  web_enter: 'يلا',
  web_peers_title: 'الأجهزة اللي على الشبكة',
  web_peers_empty: 'مفيش أجهزة ظاهرة. اتأكد إن التطبيق شغال على التليفونات التانية.',
  web_call: 'اتصل',
  web_calling: 'بيرن…',
  web_in_call: 'في مكالمة',
  web_mute: 'اكتم',
  web_unmute: 'شغّل الصوت',
  web_hangup: 'اقفل',
  web_ended: 'انتهت المكالمة',
  web_declined: 'مرفوضة',
  web_busy: 'مشغول',
  web_no_answer: 'مفيش رد',
  web_network_lost: 'انقطع الاتصال',
  web_connect_failed: 'مش قادر أوصل للجهاز',
  web_quality_good: 'الاتصال كويس',
  web_quality_fair: 'الاتصال متوسط',
  web_quality_poor: 'الاتصال ضعيف',
  web_move_closer: 'قرّب من الراوتر',
  web_secure_note:
    'دي شاشة تحذير عادية لأن الشهادة من التليفون نفسه. دوس متقدم وبعدين متابعة، وهتحتاج تعملها مرة واحدة بس على الجهاز ده.',
  web_no_media:
    'المتصفح مش بيدّيك المايك على العنوان ده. لازم تفتح العنوان اللي بيبدأ بـ https من التطبيق.',
  web_mic_denied: 'المتصفح رفض المايك. افتح إعدادات الموقع في المتصفح واسمح بالمايك.',
  web_tap_to_hear: 'دوس علشان تسمع',
  web_session_busy: 'في حد تاني فاتح الصفحة. اقفلها وحاول تاني.',
  web_session_dead: 'الاتصال بالتليفون اتقطع.',
  web_reconnect: 'جرّب تاني',
  web_phone_offline: 'التليفون اللي فاتح الصفحة مش شغال.',
  web_incognito_note: 'لو فاتح الصفحة في وضع التخفي، الشهادة هتتسأل كل مرة.',
  web_privacy: 'أي حد على نفس الواي فاي يعرف العنوان ده يقدر يفتح الصفحة ويتصل.',
  web_keep_open: 'سيب الصفحة مفتوحة طول المكالمة.',
  web_dhcp_note: 'خلّي الراوتر يدّي التليفون نفس العنوان، علشان شاشة التحذير متظهرش كل مرة.',
  web_qr_title: 'افتح من المتصفح',
  web_qr_hint: 'افتح العنوان ده من متصفح اللابتوب',
  web_copy: 'نسخ',
  web_copied: 'اتنسخ',
  web_close: 'اقفل',
  web_server_on: 'الاتصال من المتصفح',
  web_server_off: 'مقفول',
  web_session_active: (name: string) => `${name} متصل من المتصفح`,
  web_kill_session: 'اقفل الجلسة',
  web_addr_label: 'من المتصفح',
  web_not_supported_browser: 'المتصفح ده مش مدعوم في النسخة دي. جرّب Chrome أو Edge.',
  web_call_busy_err: 'في مكالمة شغالة.',
  web_generic_err: 'حصلت مشكلة، جرّب تاني.',
  web_bridging_banner: (peerName: string) => `مكالمة من المتصفح مع ${peerName}`,
} as const;

export function endReasonToArabic(reason: EndReason): string {
  switch (reason) {
    case 'HANGUP_LOCAL':
    case 'HANGUP_REMOTE':
      return AR.web_ended;
    case 'DECLINED':
      return AR.web_declined;
    case 'BUSY':
      return AR.web_busy;
    case 'NO_ANSWER':
      return AR.web_no_answer;
    case 'CONNECT_FAILED':
      return AR.web_connect_failed;
    case 'NETWORK_LOST':
      return AR.web_network_lost;
    case 'ERROR':
    default:
      return AR.web_generic_err;
  }
}

export function errorCodeToArabic(code: ErrorCode): string {
  switch (code) {
    case 'busy':
      return AR.web_call_busy_err;
    case 'session':
      return AR.web_session_dead;
    case 'badpeer':
      return AR.web_connect_failed;
    case 'unsupported':
      return AR.web_not_supported_browser;
    case 'nocall':
      return AR.web_ended;
    case 'badrequest':
    default:
      return AR.web_generic_err;
  }
}

export function qualityToArabic(level: QualityLevel): string {
  switch (level) {
    case 'GOOD':
      return AR.web_quality_good;
    case 'FAIR':
      return AR.web_quality_fair;
    case 'POOR':
      return AR.web_quality_poor;
  }
}
