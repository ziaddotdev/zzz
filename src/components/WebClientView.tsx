import { useState } from 'react';
import {
  Check,
  Copy,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume2,
} from 'lucide-react';
import {
  AR,
  qualityToArabic,
  type HostSnapshot,
  type PeerInfo,
  type QualityLevel,
} from '../shared/protocol';
import type { CallPhase, ClientScreen, LiveStats } from '../hooks/useIntercomClient';

interface WebClientViewProps {
  screen: ClientScreen;
  displayName: string;
  setDisplayName: (v: string) => void;
  sessionId: string | null;
  peers: PeerInfo[];
  activePeer: PeerInfo | null;
  phase: CallPhase;
  statusText: string;
  muted: boolean;
  durationSec: number;
  quality: QualityLevel;
  showMoveCloser: boolean;
  tapToHear: boolean;
  errorText: string | null;
  submitting: boolean;
  liveStats: LiveStats;
  showSecureNote: boolean;
  noMedia: boolean;
  enterSession: () => Promise<void>;
  leaveSession: () => Promise<void>;
  startCall: (peer: PeerInfo) => Promise<void>;
  hangup: () => Promise<void>;
  toggleMute: () => void;
  retryAudioPlay: () => Promise<void>;
  dismissSecureNote: () => void;
  returnToPeers: () => void;
  reconnect: () => void;
  hostSnapshot: HostSnapshot | null;
  onHostAccept: (callId: string) => Promise<void>;
  onHostDecline: (callId: string, reason?: 'DECLINED' | 'BUSY') => Promise<void>;
  onHostHangup: (callId: string) => Promise<void>;
  onOpenHostTab: () => void;
}

function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function WebClientView({
  screen,
  displayName,
  setDisplayName,
  sessionId,
  peers,
  activePeer,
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
  hostSnapshot,
  onHostAccept,
  onHostDecline,
  onHostHangup,
  onOpenHostTab,
}: WebClientViewProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleCopyUrl = async () => {
    if (!hostSnapshot?.url) return;
    try {
      await navigator.clipboard.writeText(hostSnapshot.url);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard may be restricted in some contexts
    }
  };

  const incomingOnHost =
    hostSnapshot?.activeCall && hostSnapshot.activeCall.state === 'Incoming'
      ? hostSnapshot.activeCall
      : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Primary column: The LAN Intercom Web Client */}
      <div className="lg:col-span-8 space-y-4">
        {noMedia && (
          <div className="rounded-xl border border-[#DC2626]/40 bg-[#DC2626]/5 px-4 py-3 text-sm text-[#111827] dark:text-[#E6EDF3]">
            {AR.web_no_media}
          </div>
        )}

        {showSecureNote && screen === 'name' && (
          <div className="rounded-xl border border-[#0F766E]/25 bg-[#0F766E]/5 dark:bg-[#14B8A6]/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-[#111827] dark:text-[#E6EDF3] leading-relaxed">
              {AR.web_secure_note}
            </p>
            <button
              type="button"
              onClick={dismissSecureNote}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] text-[#111827] dark:text-[#E6EDF3] hover:bg-[#F0F2F5] dark:hover:bg-[#1F2630] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
            >
              فهمت
            </button>
          </div>
        )}

        {errorText && (
          <div className="rounded-xl border border-[#DC2626]/40 bg-[#DC2626]/5 px-4 py-3 text-sm text-[#B91C1C] dark:text-[#FCA5A5]">
            {errorText}
          </div>
        )}

        {/* Screen 1: Name Entry */}
        {screen === 'name' && (
          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 sm:p-8">
            <div className="max-w-md space-y-6">
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] dark:text-[#E6EDF3] text-balance">
                  {AR.web_name_label}
                </h1>
                <p className="mt-2 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
                  {AR.web_name_hint}
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void enterSession();
                }}
                className="space-y-4"
              >
                <input
                  type="text"
                  maxLength={60}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="لابتوب زياد"
                  aria-label={AR.web_name_label}
                  className="w-full min-h-[48px] px-4 py-2.5 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-[#111827] dark:text-[#E6EDF3] text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
                />
                <button
                  type="submit"
                  disabled={submitting || !displayName.trim()}
                  className="w-full sm:w-auto min-h-[48px] px-8 py-2.5 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] font-semibold text-sm hover:bg-[#0D625B] dark:hover:bg-[#2DD4BF] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
                >
                  {AR.web_enter}
                </button>
              </form>
            </div>

            <div className="mt-8 pt-5 border-t border-[#DFE3E8] dark:border-[#2C3542] space-y-1.5 text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              <p>{AR.web_privacy}</p>
              <p>{AR.web_incognito_note}</p>
            </div>
          </section>
        )}

        {/* Screen 2: Peer List */}
        {screen === 'peers' && (
          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] overflow-hidden">
            <div className="px-6 py-5 border-b border-[#DFE3E8] dark:border-[#2C3542] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-[#111827] dark:text-[#E6EDF3]">
                  {AR.web_peers_title}
                </h2>
                <p className="mt-0.5 text-xs text-[#5B6472] dark:text-[#9AA4B2] truncate">
                  {displayName}
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{peers.filter((p) => p.online).length} متاح</span>
                  {sessionId && (
                    <>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono-tabular" dir="ltr">
                        {sessionId.slice(0, 12)}…
                      </span>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void leaveSession()}
                className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-medium border border-[#DFE3E8] dark:border-[#2C3542] text-[#111827] dark:text-[#E6EDF3] hover:bg-[#F0F2F5] dark:hover:bg-[#1F2630] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
              >
                خروج
              </button>
            </div>

            {peers.length === 0 ? (
              <div className="px-6 py-10 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
                {AR.web_peers_empty}
              </div>
            ) : (
              <ul className="divide-y divide-[#DFE3E8] dark:divide-[#2C3542]">
                {peers.map((peer) => {
                  const statusLabel = !peer.online
                    ? 'مش متصل'
                    : peer.busy
                      ? AR.web_busy
                      : 'متاح';
                  return (
                    <li
                      key={peer.id}
                      className="px-6 py-4 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-[#111827] dark:text-[#E6EDF3] truncate">
                          {peer.name}
                        </div>
                        <div className="mt-0.5 text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                          <span>{peer.isSelf ? 'اتصال مباشر' : 'عبر التليفون المضيف'}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span
                            className={
                              !peer.online
                                ? ''
                                : peer.busy
                                  ? 'text-[#D97706] dark:text-[#F59E0B]'
                                  : 'text-[#0F766E] dark:text-[#14B8A6]'
                            }
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!peer.online || Boolean(peer.busy) || noMedia}
                        onClick={() => void startCall(peer)}
                        className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold hover:bg-[#0D625B] dark:hover:bg-[#2DD4BF] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
                      >
                        <Phone className="w-4 h-4" />
                        <span>{AR.web_call}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="px-6 py-4 bg-[#F7F8FA] dark:bg-[#0D1117]/60 border-t border-[#DFE3E8] dark:border-[#2C3542] text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_keep_open}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {AR.web_privacy}
            </div>
          </section>
        )}

        {/* Screen 3: Active Call */}
        {screen === 'call' && (
          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] px-6 py-10 sm:py-14 text-center">
            <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {activePeer?.isSelf ? 'مكالمة مباشرة' : 'مكالمة موجّهة عبر التليفون'}
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-[#111827] dark:text-[#E6EDF3]">
              {activePeer?.name}
            </h2>
            <p className="mt-2 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
              {statusText}
            </p>

            {phase === 'active' && (
              <>
                <div
                  className="mt-6 text-4xl sm:text-5xl font-semibold text-[#111827] dark:text-[#E6EDF3] font-mono-tabular"
                  dir="ltr"
                >
                  {formatDuration(durationSec)}
                </div>

                <div className="mt-4 inline-flex items-center gap-2 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
                  <span
                    className={`inline-block w-2.5 h-2.5 rounded-full ${
                      quality === 'GOOD'
                        ? 'bg-[#16A34A]'
                        : quality === 'FAIR'
                          ? 'bg-[#D97706]'
                          : 'bg-[#DC2626]'
                    }`}
                  />
                  <span>{qualityToArabic(quality)}</span>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#5B6472] dark:text-[#9AA4B2] tabular-nums">
                  <span>RTT: {liveStats.rttMs !== null ? `${liveStats.rttMs} ms` : '—'}</span>
                  <span aria-hidden="true">·</span>
                  <span>Jitter: {liveStats.jitterMs !== null ? `${liveStats.jitterMs} ms` : '—'}</span>
                  <span aria-hidden="true">·</span>
                  <span>فقد الحزم: {liveStats.lossPct}%</span>
                  {liveStats.codec && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono-tabular">{liveStats.codec}</span>
                    </>
                  )}
                  {liveStats.candidateType && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono-tabular">{liveStats.candidateType}</span>
                    </>
                  )}
                </div>

                {showMoveCloser && (
                  <p className="mt-4 text-sm font-medium text-[#DC2626] dark:text-[#FCA5A5]">
                    {AR.web_move_closer}
                  </p>
                )}
              </>
            )}

            {tapToHear && (
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => void retryAudioPlay()}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-sm font-semibold text-[#111827] dark:text-[#E6EDF3] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Volume2 className="w-4 h-4" />
                  <span>{AR.web_tap_to_hear}</span>
                </button>
              </div>
            )}

            <div className="mt-8 flex items-center justify-center gap-3 flex-wrap">
              {phase === 'ended' ? (
                <button
                  type="button"
                  onClick={returnToPeers}
                  className="min-h-[48px] px-6 py-2.5 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  رجوع للأجهزة
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={toggleMute}
                    className={`inline-flex items-center gap-2 min-h-[48px] px-6 py-2.5 rounded-lg border text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] ${
                      muted
                        ? 'border-[#D97706] text-[#B45309] dark:text-[#FBBF24] bg-[#D97706]/10'
                        : 'border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-[#111827] dark:text-[#E6EDF3] hover:bg-[#ECEFF3] dark:hover:bg-[#1F2630]'
                    }`}
                  >
                    {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                    <span>{muted ? AR.web_unmute : AR.web_mute}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void hangup()}
                    className="inline-flex items-center gap-2 min-h-[48px] px-7 py-2.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DC2626]"
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>{AR.web_hangup}</span>
                  </button>
                </>
              )}
            </div>

            <p className="mt-8 text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_keep_open}
            </p>
          </section>
        )}

        {/* Screen 4: Busy (Second Browser Refused) */}
        {screen === 'busy' && (
          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-8 text-center space-y-5">
            <h2 className="text-xl font-bold text-[#111827] dark:text-[#E6EDF3]">
              {AR.web_session_busy}
            </h2>
            <button
              type="button"
              onClick={reconnect}
              className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {AR.web_reconnect}
            </button>
          </section>
        )}

        {/* Screen 5: Disconnected */}
        {screen === 'disconnected' && (
          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-8 text-center space-y-5">
            <h2 className="text-xl font-bold text-[#111827] dark:text-[#E6EDF3]">
              {AR.web_session_dead}
            </h2>
            <p className="text-sm text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_phone_offline}
            </p>
            <button
              type="button"
              onClick={reconnect}
              className="min-h-[44px] px-6 py-2.5 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {AR.web_reconnect}
            </button>
          </section>
        )}
      </div>

      {/* Side column: Live Hosting Phone Quick Panel */}
      <aside className="lg:col-span-4 space-y-4">
        <div className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#111827] dark:text-[#E6EDF3]">
              {AR.web_addr_label}
            </h3>
            <span className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {hostSnapshot?.serverEnabled ? 'شغال' : AR.web_server_off}
            </span>
          </div>

          {hostSnapshot?.serverEnabled ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F7F8FA] dark:bg-[#0D1117] px-3 py-2.5">
              <span className="text-xs font-mono-tabular text-[#111827] dark:text-[#E6EDF3] truncate" dir="ltr">
                {hostSnapshot.url}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                aria-label={AR.web_copy}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-md text-xs font-medium text-[#0F766E] dark:text-[#14B8A6] hover:bg-[#0F766E]/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? AR.web_copied : AR.web_copy}</span>
              </button>
            </div>
          ) : (
            <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_server_off} — فعّل الاتصال من صفحة التليفون.
            </p>
          )}

          <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2] leading-relaxed">
            {AR.web_dhcp_note}
          </p>

          <button
            type="button"
            onClick={onOpenHostTab}
            className="w-full min-h-[40px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-sm font-medium text-[#111827] dark:text-[#E6EDF3] hover:bg-[#F0F2F5] dark:hover:bg-[#1F2630] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            فتح شاشة التليفون المضيف
          </button>
        </div>

        {/* Inline incoming call answer box for effortless single-tab testing */}
        {incomingOnHost && (
          <div className="rounded-xl border border-[#0F766E]/40 bg-white dark:bg-[#161B22] p-5 space-y-4">
            <div>
              <p className="text-xs text-[#0F766E] dark:text-[#14B8A6] font-medium">
                {incomingOnHost.origin === 'WEB_DIRECT'
                  ? 'مكالمة واردة على التليفون المضيف'
                  : `مكالمة واردة على ${incomingOnHost.peerName}`}
              </p>
              <p className="mt-1 text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
                {incomingOnHost.callerName}
              </p>
              <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                {AR.web_addr_label}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void onHostAccept(incomingOnHost.callId)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                رد
              </button>
              <button
                type="button"
                onClick={() => void onHostDecline(incomingOnHost.callId, 'DECLINED')}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-[#DC2626] dark:text-[#FCA5A5] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                ارفض
              </button>
              <button
                type="button"
                onClick={() => void onHostDecline(incomingOnHost.callId, 'BUSY')}
                className="w-full min-h-[40px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-[#5B6472] dark:text-[#9AA4B2] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                محاكاة مشغول
              </button>
            </div>
          </div>
        )}

        {hostSnapshot?.activeCall && hostSnapshot.activeCall.state !== 'Incoming' && (
          <div className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-5 space-y-3">
            <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_bridging_banner(hostSnapshot.activeCall.peerName)}
            </p>
            <button
              type="button"
              onClick={() => void onHostHangup(hostSnapshot.activeCall!.callId)}
              className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              اقفل من التليفون
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
