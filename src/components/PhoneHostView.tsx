import { useState } from 'react';
import {
  Check,
  Copy,
  Plus,
  QrCode,
  Trash2,
  X,
} from 'lucide-react';
import { AR, type HostSnapshot } from '../shared/protocol';
import { QrCodeCanvas } from './QrCodeCanvas';

interface PhoneHostViewProps {
  snapshot: HostSnapshot | null;
  connected: boolean;
  onToggleServer: (enabled: boolean) => Promise<void>;
  onKillSession: () => Promise<void>;
  onAcceptCall: (callId: string) => Promise<void>;
  onDeclineCall: (callId: string, reason?: 'DECLINED' | 'BUSY') => Promise<void>;
  onHangupCall: (callId: string) => Promise<void>;
  onManagePeer: (payload: {
    action: 'toggle-online' | 'toggle-busy' | 'add' | 'remove';
    peerId?: string;
    name?: string;
  }) => Promise<void>;
}

export function PhoneHostView({
  snapshot,
  connected,
  onToggleServer,
  onKillSession,
  onAcceptCall,
  onDeclineCall,
  onHangupCall,
  onManagePeer,
}: PhoneHostViewProps) {
  const [showQrModal, setShowQrModal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [newPeerName, setNewPeerName] = useState('');
  const [rawCandidate, setRawCandidate] = useState(
    'candidate:1 1 udp 2122260223 a4f2c1d8-7b1e-4d5a-9c21-1f8e2b3c4d5e.local 54321 typ host',
  );
  const [rewriteIp, setRewriteIp] = useState('192.168.1.10');
  const [rewriteResult, setRewriteResult] = useState<{
    candidate: string;
    rewrittenFrom?: string;
  } | null>(null);

  if (!snapshot) {
    return (
      <div className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-8 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
        جاري تحميل حالة التليفون المضيف…
      </div>
    );
  }

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(snapshot.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleAddPeer = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPeerName.trim();
    if (!clean) return;
    await onManagePeer({ action: 'add', name: clean });
    setNewPeerName('');
  };

  const handleTestRewrite = async () => {
    const res = await fetch('/api/host/test-rewrite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate: rawCandidate, remoteIp: rewriteIp }),
    });
    if (res.ok) {
      setRewriteResult(
        (await res.json()) as { candidate: string; rewrittenFrom?: string },
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Top host controls: server switch, URL, QR, active session */}
      <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#111827] dark:text-[#E6EDF3]">
              {AR.web_server_on}
            </h1>
            <p className="mt-1 text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {connected ? 'متصل بمحرك التليفون' : 'انقطع الاتصال بلوحة التحكم'}
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>TLS 1.2 / 1.3</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono-tabular">TCP 47821 / HTTPS 8443</span>
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={snapshot.serverEnabled}
            onClick={() => void onToggleServer(!snapshot.serverEnabled)}
            className={`min-h-[44px] px-5 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              snapshot.serverEnabled
                ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E]'
                : 'bg-[#F0F2F5] dark:bg-[#1F2630] text-[#5B6472] dark:text-[#9AA4B2] border border-[#DFE3E8] dark:border-[#2C3542]'
            }`}
          >
            {snapshot.serverEnabled ? 'شغال — إيقاف' : `${AR.web_server_off} — تشغيل`}
          </button>
        </div>

        {/* Address row */}
        <div className="pt-5 border-t border-[#DFE3E8] dark:border-[#2C3542] flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_addr_label}
            </div>
            {snapshot.serverEnabled ? (
              <div
                className="mt-1 text-lg font-semibold font-mono-tabular text-[#111827] dark:text-[#E6EDF3] select-all"
                dir="ltr"
              >
                {snapshot.url}
              </div>
            ) : (
              <div className="mt-1 text-base font-medium text-[#5B6472] dark:text-[#9AA4B2]">
                {AR.web_server_off}
              </div>
            )}
            <p className="mt-1 text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              {AR.web_dhcp_note}
            </p>
          </div>

          {snapshot.serverEnabled && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void copyUrl()}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-sm font-medium text-[#111827] dark:text-[#E6EDF3] cursor-pointer whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? AR.web_copied : AR.web_copy}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-sm font-medium text-[#111827] dark:text-[#E6EDF3] cursor-pointer whitespace-nowrap shrink-0"
              >
                <QrCode className="w-4 h-4" />
                <span>QR</span>
              </button>
            </div>
          )}
        </div>

        {/* Active Web Session row */}
        {snapshot.session && (
          <div className="pt-5 border-t border-[#DFE3E8] dark:border-[#2C3542] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-[#111827] dark:text-[#E6EDF3]">
                {AR.web_session_active(snapshot.session.name)}
              </div>
              <div className="text-xs text-[#5B6472] dark:text-[#9AA4B2] tabular-nums">
                <span dir="ltr" className="font-mono-tabular">
                  {snapshot.session.sessionId}
                </span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>أحداث بالذاكرة: {snapshot.session.queuedEvents} / 200</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onKillSession()}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {AR.web_kill_session}
            </button>
          </div>
        )}

        {/* Active Call banner inside Phone Host */}
        {snapshot.activeCall && (
          <div className="pt-5 border-t border-[#DFE3E8] dark:border-[#2C3542] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-[#0F766E] dark:text-[#14B8A6]">
                {snapshot.activeCall.origin === 'WEB_DIRECT'
                  ? 'مكالمة مباشرة (WEB_DIRECT)'
                  : 'مكالمة موجّهة (WEB_BRIDGED · RelayMode)'}
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{snapshot.activeCall.state}</span>
              </div>
              <div className="mt-1 text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
                {AR.web_bridging_banner(snapshot.activeCall.peerName)}
              </div>
              <div className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                المتصل: {snapshot.activeCall.callerName}
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>Offer: {snapshot.activeCall.offerReceived ? 'مستلم' : 'في الانتظار'}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>ICE: {snapshot.activeCall.pendingIceCandidates.length}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              {snapshot.activeCall.state === 'Incoming' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void onAcceptCall(snapshot.activeCall!.callId)}
                    className="min-h-[44px] px-5 py-2 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    رد
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeclineCall(snapshot.activeCall!.callId, 'DECLINED')}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-[#DC2626] dark:text-[#FCA5A5] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    ارفض
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeclineCall(snapshot.activeCall!.callId, 'BUSY')}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-[#5B6472] dark:text-[#9AA4B2] text-sm font-medium cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {AR.web_busy}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void onHangupCall(snapshot.activeCall!.callId)}
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  {AR.web_hangup}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Peer management */}
        <section className="lg:col-span-6 rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DFE3E8] dark:border-[#2C3542]">
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
              إدارة أجهزة الشبكة
            </h2>
            <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2] mt-0.5">
              أي تغيير هنا يتبعت فوراً للمتصفح عبر حدث peers.
            </p>
          </div>

          <ul className="divide-y divide-[#DFE3E8] dark:divide-[#2C3542]">
            {[snapshot.self, ...snapshot.peers].map((p) => (
              <li key={p.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#111827] dark:text-[#E6EDF3] truncate">
                    {p.name}
                  </div>
                  <div className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                    {p.isSelf ? 'مضيف' : 'هاتف آخر'}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>{!p.online ? 'غير متصل' : p.busy ? AR.web_busy : 'متاح'}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!p.isSelf && (
                    <button
                      type="button"
                      onClick={() => void onManagePeer({ action: 'toggle-online', peerId: p.id })}
                      className="min-h-[36px] px-3 rounded-md border border-[#DFE3E8] dark:border-[#2C3542] text-xs font-medium text-[#111827] dark:text-[#E6EDF3] cursor-pointer whitespace-nowrap"
                    >
                      {p.online ? 'افصل' : 'وصّل'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!p.online}
                    onClick={() => void onManagePeer({ action: 'toggle-busy', peerId: p.id })}
                    className="min-h-[36px] px-3 rounded-md border border-[#DFE3E8] dark:border-[#2C3542] text-xs font-medium text-[#111827] dark:text-[#E6EDF3] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {p.busy ? 'متاح' : AR.web_busy}
                  </button>
                  {!p.isSelf && (
                    <button
                      type="button"
                      aria-label={`حذف ${p.name}`}
                      onClick={() => void onManagePeer({ action: 'remove', peerId: p.id })}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md text-[#5B6472] hover:text-[#DC2626] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <form
            onSubmit={(e) => void handleAddPeer(e)}
            className="px-6 py-4 border-t border-[#DFE3E8] dark:border-[#2C3542] flex items-center gap-2"
          >
            <input
              type="text"
              value={newPeerName}
              onChange={(e) => setNewPeerName(e.target.value)}
              placeholder="اسم جهاز جديد (مثلاً: تليفون الغرفة)"
              maxLength={40}
              className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-sm text-[#111827] dark:text-[#E6EDF3]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة</span>
            </button>
          </form>
        </section>

        {/* Certificate Spec & .local mDNS Candidate Rewriter */}
        <div className="lg:col-span-6 space-y-6">
          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 space-y-3">
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
              مواصفات شهادة TLS الذاتية
            </h2>
            <dl className="divide-y divide-[#DFE3E8] dark:divide-[#2C3542] text-sm">
              <div className="py-2 flex items-center justify-between gap-4">
                <dt className="text-[#5B6472] dark:text-[#9AA4B2]">المفتاح</dt>
                <dd className="font-mono-tabular text-[#111827] dark:text-[#E6EDF3]" dir="ltr">
                  {snapshot.certInfo.keyType}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-4">
                <dt className="text-[#5B6472] dark:text-[#9AA4B2]">SAN</dt>
                <dd className="font-mono-tabular text-xs text-[#111827] dark:text-[#E6EDF3] text-left" dir="ltr">
                  {snapshot.certInfo.san.join(', ')}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-4">
                <dt className="text-[#5B6472] dark:text-[#9AA4B2]">القيود</dt>
                <dd className="font-mono-tabular text-[#111827] dark:text-[#E6EDF3]" dir="ltr">
                  {snapshot.certInfo.basicConstraints}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-4">
                <dt className="text-[#5B6472] dark:text-[#9AA4B2]">EKU</dt>
                <dd className="font-mono-tabular text-[#111827] dark:text-[#E6EDF3]" dir="ltr">
                  {snapshot.certInfo.eku}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-4">
                <dt className="text-[#5B6472] dark:text-[#9AA4B2]">الصلاحية</dt>
                <dd className="tabular-nums text-[#111827] dark:text-[#E6EDF3]">
                  {snapshot.certInfo.validDays} يوم
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 space-y-3">
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
              اختبار تحويل عنوان mDNS (.local)
            </h2>
            <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
              يستبدل أي عنوان ينتهي بـ .local بعنوان IP الخاص باللابتوب قبل تمريره إلى WebRTC.
            </p>
            <div className="space-y-2.5">
              <input
                type="text"
                dir="ltr"
                value={rawCandidate}
                onChange={(e) => setRawCandidate(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-xs font-mono-tabular text-[#111827] dark:text-[#E6EDF3]"
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={rewriteIp}
                  onChange={(e) => setRewriteIp(e.target.value)}
                  className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] bg-[#F7F8FA] dark:bg-[#0D1117] text-xs font-mono-tabular text-[#111827] dark:text-[#E6EDF3]"
                />
                <button
                  type="button"
                  onClick={() => void handleTestRewrite()}
                  className="min-h-[40px] px-4 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  تحويل
                </button>
              </div>
              {rewriteResult && (
                <div className="rounded-lg bg-[#F7F8FA] dark:bg-[#0D1117] p-3 space-y-1">
                  <div className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                    {rewriteResult.rewrittenFrom
                      ? `تم استبدال ${rewriteResult.rewrittenFrom} بـ ${rewriteIp}`
                      : 'لا يوجد عنوان .local للتعديل'}
                  </div>
                  <div className="text-xs font-mono-tabular break-all text-[#111827] dark:text-[#E6EDF3]" dir="ltr">
                    {rewriteResult.candidate}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Signaling timeline */}
      <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#DFE3E8] dark:border-[#2C3542] flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
            سجل الإشارات المباشر
          </h2>
          <span className="text-xs text-[#5B6472] dark:text-[#9AA4B2] tabular-nums">
            {snapshot.recentSignals.length} رسالة
          </span>
        </div>

        {snapshot.recentSignals.length === 0 ? (
          <div className="px-6 py-8 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
            لسه مفيش إشارات. ابدأ جلسة أو مكالمة من تبويب المكالمات علشان تشوف التبادل لحظة بلحظة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="border-b border-[#DFE3E8] dark:border-[#2C3542] text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                <tr>
                  <th className="py-2.5 px-6 font-medium">الوقت</th>
                  <th className="py-2.5 px-4 font-medium">الاتجاه</th>
                  <th className="py-2.5 px-4 font-medium">النوع</th>
                  <th className="py-2.5 px-6 font-medium">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFE3E8] dark:divide-[#2C3542]">
                {snapshot.recentSignals.map((sig) => (
                  <tr key={sig.id}>
                    <td className="py-2.5 px-6 text-xs font-mono-tabular text-[#5B6472] dark:text-[#9AA4B2] whitespace-nowrap" dir="ltr">
                      {sig.at}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-[#5B6472] dark:text-[#9AA4B2] whitespace-nowrap">
                      {sig.direction === 'browser_to_phone' ? 'متصفح ← هاتف' : 'هاتف ← متصفح'}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-mono-tabular font-semibold text-[#111827] dark:text-[#E6EDF3] whitespace-nowrap" dir="ltr">
                      {sig.kind}
                    </td>
                    <td className="py-2.5 px-6 text-xs text-[#111827] dark:text-[#E6EDF3]">
                      {sig.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* QR Code Dialog (Spec §3.1, §10.4) */}
      {showQrModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={AR.web_qr_title}
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 text-center space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#111827] dark:text-[#E6EDF3]">
                {AR.web_qr_title}
              </h2>
              <button
                type="button"
                aria-label={AR.web_close}
                onClick={() => setShowQrModal(false)}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#5B6472] hover:bg-[#F0F2F5] dark:hover:bg-[#1F2630] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex justify-center">
              <QrCodeCanvas value={snapshot.url} size={220} />
            </div>

            <div>
              <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
                {AR.web_qr_hint}
              </p>
              <p
                className="mt-1.5 text-base font-semibold font-mono-tabular text-[#111827] dark:text-[#E6EDF3] select-all"
                dir="ltr"
              >
                {snapshot.url}
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void copyUrl()}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#042F2E] text-sm font-semibold cursor-pointer whitespace-nowrap"
              >
                {copied ? AR.web_copied : AR.web_copy}
              </button>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-sm font-medium text-[#111827] dark:text-[#E6EDF3] cursor-pointer whitespace-nowrap"
              >
                {AR.web_close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
