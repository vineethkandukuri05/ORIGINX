import { ArrowLeft, ChevronLeft, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EmailDetail, EmailItem, EmailPage, Reply, RiskClass } from "../shared/types";
import { AnalysisDetail } from "./AnalysisDetail";
import { riskStyle } from "../shared/risk";
import { send } from "./send";

const FILTERS: { value: RiskClass | undefined; label: string }[] = [
  { value: undefined, label: "All" },
  { value: "CRITICAL", label: "Critical" },
  { value: "HIGH", label: "High" },
  { value: "MEDIUM", label: "Medium" },
  { value: "LOW", label: "Low" },
  { value: "SAFE", label: "Safe" },
];

const PAGE = 25; // same as the backend's

/** Dates the way Gmail lists them: 9:39 AM, Dec 26, 12/27/25. */
export function mailDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/, " ");
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" });
}

const ICON_BUTTON = "rounded-full p-1.5 text-slate-300 hover:bg-navy-700 disabled:opacity-30 disabled:hover:bg-transparent";

/** One line like Gmail's when there is room; sender above subject in a narrow side panel. */
function EmailRow({ item, onOpen }: { item: EmailItem; onOpen: () => void }) {
  const s = riskStyle(item.risk_class);
  return (
    <li>
      <button type="button" onClick={onOpen} title={`${s.label} (${item.score}/100)`}
        className="flex w-full items-start gap-3 px-3 py-2.5 text-left text-[13px] leading-5 hover:bg-navy-800 focus-visible:bg-navy-800 sm:items-center">
        <span className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full sm:mt-0" style={{ backgroundColor: s.hex }} aria-hidden />
        <span className="sr-only">{s.label}</span>
        <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-4">
          <span className="truncate font-semibold text-slate-100 sm:w-40 sm:shrink-0">{item.from_name || item.from_addr || "Unknown sender"}</span>
          <span className="min-w-0 flex-1 truncate text-slate-400">
            {item.risk_class !== "SAFE" && <span className={`mr-1.5 rounded px-1.5 py-px text-[11px] font-semibold ring-1 ring-inset ${s.badge}`} aria-hidden>{s.label}</span>}
            <span className="font-semibold text-slate-100">{item.subject || "(no subject)"}</span>
            {item.about && ` - ${item.about}`}
          </span>
        </span>
        {item.sent_at && <time dateTime={item.sent_at} className="shrink-0 text-xs font-semibold leading-5 text-slate-300">{mailDate(item.sent_at)}</time>}
      </button>
    </li>
  );
}

export function EmailSecurity({
  selectedGmailId,
  onSelect,
}: {
  selectedGmailId?: string | null;
  onSelect: (gmailId: string | null) => void;
}) {
  const [risk, setRisk] = useState<RiskClass | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<Reply<EmailPage> | null>(null);
  const [detail, setDetail] = useState<Reply<EmailDetail> | null>(null);
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    setList(await send<EmailPage>({ type: "emails/list", page, risk }));
  }, [page, risk]);

  useEffect(() => {
    if (selectedGmailId) return;
    loadList();
  }, [selectedGmailId, loadList]);

  const current = useRef(selectedGmailId);
  current.current = selectedGmailId;
  // A slow reply for an email the user has since left must never replace the one on screen.
  const show = (id: string, r: Reply<EmailDetail>) => { if (current.current === id) setDetail(r); };

  const loadDetail = useCallback(async () => {
    if (!selectedGmailId) return;
    const id = selectedGmailId;
    show(id, await send<EmailDetail>({ type: "email/get", gmailId: id }));
  }, [selectedGmailId]);

  useEffect(() => {
    if (!selectedGmailId) {
      setDetail(null);
      return;
    }
    setDetail(null);
    loadDetail();
  }, [selectedGmailId, loadDetail]);

  const detailStatus = detail?.ok ? detail.data.status : null;
  useEffect(() => {
    if (detailStatus !== "queued" && detailStatus !== "scanning") return;
    const t = setInterval(loadDetail, 5000);
    return () => clearInterval(t);
  }, [detailStatus, loadDetail]);

  const rescan = async () => {
    if (!selectedGmailId) return;
    setBusy(true);
    const id = selectedGmailId;
    show(id, await send<EmailDetail>({ type: "email/rescan", gmailId: id }));
    setBusy(false);
  };

  if (selectedGmailId) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            Back to emails
          </button>
          {detail?.ok && (detail.data.status === "done" || detail.data.status === "failed") && (
            <button
              type="button"
              onClick={rescan}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-navy-600 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-navy-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} aria-hidden />
              Rescan
            </button>
          )}
        </div>

        <div className="rounded-xl border border-navy-700 bg-navy-900 p-4">
          {!detail ? (
            <p className="flex items-center gap-2 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Loading analysis…
            </p>
          ) : !detail.ok ? (
            <p className="text-sm text-red-300">{detail.error}</p>
          ) : detail.data.status === "done" ? (
            <AnalysisDetail detail={detail.data} showTechnical />
          ) : detail.data.status === "failed" ? (
            <div className="space-y-1 text-sm">
              <p className="text-slate-300">This email couldn't be analysed.</p>
              <p className="text-red-300">{detail.data.error}</p>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {detail.data.status === "scanning" ? "Scanning this email…" : "Waiting to be scanned…"}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by risk level">
        {FILTERS.map((f) => {
          const active = risk === f.value;
          return (
            <button
              key={f.label}
              type="button"
              onClick={() => { setRisk(f.value); setPage(1); }}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                active
                  ? "bg-sky-500 text-navy-950"
                  : "border border-navy-600 bg-navy-900 text-slate-300 hover:bg-navy-800"
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-xl border border-navy-700 bg-navy-900">
        <div className="flex items-center gap-1 border-b border-navy-700 px-2 py-1.5">
          <button type="button" onClick={loadList} aria-label="Refresh" title="Refresh" className={ICON_BUTTON}>
            <RefreshCw className="h-4 w-4" aria-hidden />
          </button>
          <span className="ml-auto pr-1 text-xs tabular-nums text-slate-400">
            {list?.ok && list.data.items.length > 0 && `${(list.data.page - 1) * PAGE + 1}–${(list.data.page - 1) * PAGE + list.data.items.length}`}
          </span>
          <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}
            aria-label="Newer emails" title="Newer" className={ICON_BUTTON}>
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" onClick={() => setPage((p) => p + 1)} disabled={!list?.ok || !list.data.has_more}
            aria-label="Older emails" title="Older" className={ICON_BUTTON}>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {!list ? (
          <p className="flex items-center gap-2 px-4 py-8 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading emails…
          </p>
        ) : !list.ok ? (
          <p className="bg-red-500/10 p-4 text-sm text-red-300">{list.error}</p>
        ) : list.data.items.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">No emails match this filter yet.</p>
        ) : (
          <ul className="divide-y divide-navy-700">
            {list.data.items.map((item) => <EmailRow key={item.gmail_id} item={item} onOpen={() => onSelect(item.gmail_id)} />)}
          </ul>
        )}
      </div>
    </div>
  );
}
