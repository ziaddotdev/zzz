import { useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { AR } from './shared/protocol';
import { useIntercomClient } from './hooks/useIntercomClient';
import { usePhoneHost } from './hooks/usePhoneHost';
import { WebClientView } from './components/WebClientView';
import { PhoneHostView } from './components/PhoneHostView';
import { ArtifactsView } from './components/ArtifactsView';

type Tab = 'client' | 'host' | 'artifacts';

export default function App() {
  const [tab, setTab] = useState<Tab>('client');
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const client = useIntercomClient(remoteAudioRef);
  const host = usePhoneHost();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#0D1117] text-[#111827] dark:text-[#E6EDF3]">
      {/* Top Bar Contract: exactly 3 zones (Wordmark — Nav Links — 1 Primary Control) */}
      <header className="sticky top-0 z-30 border-b border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA]/95 dark:bg-[#0D1117]/95 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setTab('client')}
            className="text-xl font-bold tracking-tight text-[#111827] dark:text-[#E6EDF3] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {AR.web_title}
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setTab('client')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'client'
                  ? 'border-[#0F766E] dark:border-[#14B8A6] text-[#111827] dark:text-[#E6EDF3] font-semibold'
                  : 'border-transparent text-[#5B6472] dark:text-[#9AA4B2] hover:text-[#111827] dark:hover:text-[#E6EDF3]'
              }`}
            >
              المكالمات
            </button>
            <button
              type="button"
              onClick={() => setTab('host')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'host'
                  ? 'border-[#0F766E] dark:border-[#14B8A6] text-[#111827] dark:text-[#E6EDF3] font-semibold'
                  : 'border-transparent text-[#5B6472] dark:text-[#9AA4B2] hover:text-[#111827] dark:hover:text-[#E6EDF3]'
              }`}
            >
              التليفون
            </button>
            <button
              type="button"
              onClick={() => setTab('artifacts')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'artifacts'
                  ? 'border-[#0F766E] dark:border-[#14B8A6] text-[#111827] dark:text-[#E6EDF3] font-semibold'
                  : 'border-transparent text-[#5B6472] dark:text-[#9AA4B2] hover:text-[#111827] dark:hover:text-[#E6EDF3]'
              }`}
            >
              الملفات
            </button>
          </nav>

          {/* Zone 3: 1 compact primary action (Theme toggle) */}
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            aria-label={dark ? 'الوضع النهاري' : 'الوضع الليلي'}
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-3 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] text-[#111827] dark:text-[#E6EDF3] hover:bg-[#F0F2F5] dark:hover:bg-[#1F2630] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        {tab === 'client' && (
          <WebClientView
            screen={client.screen}
            displayName={client.displayName}
            setDisplayName={client.setDisplayName}
            sessionId={client.sessionId}
            peers={client.peers}
            activePeer={client.activePeer}
            phase={client.phase}
            statusText={client.statusText}
            muted={client.muted}
            durationSec={client.durationSec}
            quality={client.quality}
            showMoveCloser={client.showMoveCloser}
            tapToHear={client.tapToHear}
            errorText={client.errorText}
            submitting={client.submitting}
            liveStats={client.liveStats}
            showSecureNote={client.showSecureNote}
            noMedia={client.noMedia}
            enterSession={client.enterSession}
            leaveSession={client.leaveSession}
            startCall={client.startCall}
            hangup={client.hangup}
            toggleMute={client.toggleMute}
            retryAudioPlay={client.retryAudioPlay}
            dismissSecureNote={client.dismissSecureNote}
            returnToPeers={client.returnToPeers}
            reconnect={client.reconnect}
            hostSnapshot={host.snapshot}
            onHostAccept={host.acceptCall}
            onHostDecline={host.declineCall}
            onHostHangup={host.hangupCall}
            onOpenHostTab={() => setTab('host')}
          />
        )}

        {tab === 'host' && (
          <PhoneHostView
            snapshot={host.snapshot}
            connected={host.connected}
            onToggleServer={host.toggleServer}
            onKillSession={host.killSession}
            onAcceptCall={host.acceptCall}
            onDeclineCall={host.declineCall}
            onHangupCall={host.hangupCall}
            onManagePeer={host.managePeer}
          />
        )}

        {tab === 'artifacts' && <ArtifactsView />}
      </main>

      {/* Pre-mounted <audio> element per Spec §4.6 & §8.6 */}
      <audio id="remote" ref={remoteAudioRef} autoPlay playsInline />
    </div>
  );
}
