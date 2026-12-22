import { useEffect, useState } from 'react';
import { Check, Copy, FileCode } from 'lucide-react';
import { AR } from '../shared/protocol';

interface ParityEntry {
  file: string;
  distHash: string | null;
  assetHash: string | null;
  identical: boolean;
}

interface AuditHit {
  file: string;
  pattern: string;
  count: number;
}

interface ArtifactsResponse {
  webFiles: string[];
  assetFiles: string[];
  kotlinFiles: string[];
  parity: ParityEntry[];
  auditHits: AuditHit[];
}

interface LoadedFile {
  path: string;
  bytes: number;
  sha256: string;
  content: string;
}

export function ArtifactsView() {
  const [data, setData] = useState<ArtifactsResponse | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>('web/src/app.ts');
  const [loadedFile, setLoadedFile] = useState<LoadedFile | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/artifacts');
      if (res.ok) {
        const json = (await res.json()) as ArtifactsResponse;
        setData(json);
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedPath) return;
    void (async () => {
      const res = await fetch(`/api/artifacts/file?path=${encodeURIComponent(selectedPath)}`);
      if (res.ok) {
        setLoadedFile((await res.json()) as LoadedFile);
      }
    })();
  }, [selectedPath]);

  const handleCopy = async () => {
    if (!loadedFile) return;
    try {
      await navigator.clipboard.writeText(loadedFile.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  if (!data) {
    return (
      <div className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-8 text-sm text-[#5B6472] dark:text-[#9AA4B2]">
        جاري فحص ملفات المشروع…
      </div>
    );
  }

  const allGroups = [
    { title: 'العميل المستقل (web/)', files: data.webFiles },
    { title: 'أصول الأندرويد (assets/web/)', files: data.assetFiles },
    { title: 'ملفات Kotlin المرفقة', files: data.kotlinFiles },
  ];

  return (
    <div className="space-y-6">
      {/* Parity & Offline Audit Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 space-y-3">
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
            تطابق النسختين (SHA-256)
          </h2>
          <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
            مقارنة بايت ببايت بين web/dist و app/src/main/assets/web.
          </p>
          <ul className="divide-y divide-[#DFE3E8] dark:divide-[#2C3542] text-sm">
            {data.parity.map((p) => (
              <li key={p.file} className="py-2.5 flex items-center justify-between gap-4">
                <span className="font-mono-tabular text-[#111827] dark:text-[#E6EDF3]" dir="ltr">
                  {p.file}
                </span>
                <span className="text-xs text-[#5B6472] dark:text-[#9AA4B2] tabular-nums">
                  <span dir="ltr" className="font-mono-tabular">{p.distHash ?? '—'}</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className={p.identical ? 'text-[#0F766E] dark:text-[#14B8A6] font-medium' : 'text-[#DC2626]'}>
                    {p.identical ? 'متطابق' : 'مختلف'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] p-6 space-y-3">
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E6EDF3]">
            فحص العمل بدون إنترنت
          </h2>
          <p className="text-xs text-[#5B6472] dark:text-[#9AA4B2]">
            البحث داخل أصول العميل عن أي روابط خارجية أو STUN/TURN.
          </p>
          {data.auditHits.length === 0 ? (
            <div className="pt-2 text-sm font-medium text-[#0F766E] dark:text-[#14B8A6]">
              0 روابط خارجية · خالي من CDN و STUN و TURN
            </div>
          ) : (
            <ul className="divide-y divide-[#DFE3E8] dark:divide-[#2C3542] text-sm">
              {data.auditHits.map((hit, idx) => (
                <li key={`${hit.file}-${idx}`} className="py-2 flex items-center justify-between">
                  <span className="font-mono-tabular" dir="ltr">{hit.file}</span>
                  <span className="text-xs text-[#DC2626] font-mono-tabular" dir="ltr">
                    {hit.pattern} ({hit.count})
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="pt-4 border-t border-[#DFE3E8] dark:border-[#2C3542]">
            <a
              href="/standalone/"
              className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-sm font-medium text-[#111827] dark:text-[#E6EDF3] hover:bg-[#F0F2F5] dark:hover:bg-[#1F2630] transition-colors whitespace-nowrap"
            >
              معاينة النسخة المستقلة (/standalone/)
            </a>
          </div>
        </section>
      </div>

      {/* File browser + Code viewer */}
      <section className="rounded-xl border border-[#DFE3E8] dark:border-[#2C3542] bg-white dark:bg-[#161B22] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-l border-[#DFE3E8] dark:border-[#2C3542] p-4 space-y-5 max-h-[600px] overflow-y-auto">
          {allGroups.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <h3 className="px-2 text-xs font-semibold text-[#5B6472] dark:text-[#9AA4B2]">
                {group.title}
              </h3>
              <ul className="space-y-0.5">
                {group.files.map((filePath) => {
                  const active = filePath === selectedPath;
                  const shortName = filePath.split('/').pop() ?? filePath;
                  return (
                    <li key={filePath}>
                      <button
                        type="button"
                        onClick={() => setSelectedPath(filePath)}
                        className={`w-full text-right px-2.5 py-2 rounded-lg flex items-center gap-2 text-xs font-mono-tabular transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0F766E]/10 text-[#0F766E] dark:text-[#14B8A6] font-semibold'
                            : 'text-[#111827] dark:text-[#E6EDF3] hover:bg-[#F7F8FA] dark:hover:bg-[#0D1117]'
                        }`}
                        dir="ltr"
                      >
                        <FileCode className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{shortName}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </aside>

        <div className="lg:col-span-8 flex flex-col min-w-0">
          <div className="px-5 py-3 border-b border-[#DFE3E8] dark:border-[#2C3542] flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-mono-tabular font-semibold text-[#111827] dark:text-[#E6EDF3] truncate" dir="ltr">
                {loadedFile?.path ?? selectedPath}
              </div>
              {loadedFile && (
                <div className="text-[11px] text-[#5B6472] dark:text-[#9AA4B2] font-mono-tabular" dir="ltr">
                  {loadedFile.bytes.toLocaleString()} bytes · sha256:{loadedFile.sha256}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#DFE3E8] dark:border-[#2C3542] text-xs font-medium text-[#111827] dark:text-[#E6EDF3] cursor-pointer whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? AR.web_copied : AR.web_copy}</span>
            </button>
          </div>

          <pre
            dir="ltr"
            className="flex-1 p-5 text-xs leading-relaxed font-mono-tabular overflow-auto max-h-[540px] bg-[#F7F8FA] dark:bg-[#0D1117] text-[#111827] dark:text-[#E6EDF3]"
          >
            {loadedFile?.content ?? ''}
          </pre>
        </div>
      </section>
    </div>
  );
}
