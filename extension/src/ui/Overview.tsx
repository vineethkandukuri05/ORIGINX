import { ArrowRight, CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { EmailItem, Me, Reply, ScanStatus } from "../shared/types";
import { RiskBadge } from "./RiskBadge";
import { send } from "./send";

export type Tab = "overview" | "emails" | "activity" | "settings";

function StatCard({ label, value, accent }: { label: string; value: number; accent: string }) {
  return (
    <div data-stat className="rounded-xl border border-navy-700 bg-navy-900 p-3.5">
      <div data-value className={`text-2xl font-bold tabular-nums leading-none ${accent}`}>{value}</div>
      <div className="mt-1.5 text-xs font-medium text-slate-400">{label}</div>
    </div>
  );
}

export function Overview({ me, onOpen }: { me: Me; onOpen: (tab: Tab, gmailId?: string) => void }) {
  const [status, setStatus] = useState<Reply<ScanStatus> | null>(null);
  const [latest, setLatest] = useState<Reply<EmailItem | null> | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      send<ScanStatus>({ type: "scan/status" }),
      send<EmailItem | null>({ type: "emails/latest" }),
    ]).then(([s, l]) => {
      if (!active) return;
      setStatus(s);
      setLatest(l);
    });
    return () => { active = false; };
  }, []);

  if (!status || !latest) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading overview…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl border border-navy-700 bg-navy-900 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Connected account</p>
          <p className="truncate text-sm font-medium text-slate-100">{me.email}</p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
          me.connected ? "bg-green-500/15 text-green-300 ring-green-500/30" : "bg-red-500/15 text-red-300 ring-red-500/30"}`}>
          {me.connected ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : <XCircle className="h-3 w-3" aria-hidden />}
          {me.connected ? "Active" : "Disconnected"}
        </span>
      </div>
      <p className="px-1 text-xs text-slate-400">
        Automatic scanning: {me.auto_scan ? "On" : "Off"} · New emails: {me.scan_new ? "On" : "Off"}
      </p>

      {!status.ok ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{status.error}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <StatCard label="High risk" value={status.data.high} accent="text-orange-400" />
          <StatCard label="Critical" value={status.data.critical} accent="text-red-400" />
        </div>
      )}

      <section className="space-y-2 rounded-xl border border-navy-700 bg-navy-900 p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
            Latest email
          </h2>
          <button
            type="button"
            onClick={() => onOpen("emails")}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            View all <ArrowRight className="h-3 w-3" aria-hidden />
          </button>
        </div>

        {!latest.ok ? (
          <p className="text-sm text-red-300">{latest.error}</p>
        ) : !latest.data ? (
          <p className="py-2 text-sm text-slate-400">No emails analysed yet.</p>
        ) : (
          <button
            type="button"
            onClick={() => onOpen("emails", latest.data!.gmail_id)}
            className="w-full rounded-lg border border-navy-600 bg-navy-950/60 p-3 text-left transition-colors hover:border-sky-500/50 hover:bg-navy-800/80"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="truncate text-sm font-medium text-slate-100">{latest.data.subject || "(no subject)"}</p>
              <RiskBadge cls={latest.data.risk_class} score={latest.data.score} />
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {latest.data.from_name ? `${latest.data.from_name} · ` : ""}{latest.data.from_addr || "Unknown sender"}
            </p>
            {latest.data.about && <p className="mt-2 line-clamp-2 text-xs text-slate-300">{latest.data.about}</p>}
          </button>
        )}
      </section>

      {status.ok && (
        <button
          type="button"
          onClick={() => onOpen("activity")}
          className="flex w-full items-center justify-between rounded-xl border border-navy-700 bg-navy-900 px-3.5 py-2.5 text-left text-xs text-slate-300 hover:border-navy-600 hover:bg-navy-800"
        >
          <span>
            <span className="font-semibold text-slate-100">{status.data.done}</span> emails scanned
            {status.data.queued + status.data.scanning > 0 ? ` · ${status.data.queued + status.data.scanning} waiting` : ""}
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden />
        </button>
      )}
    </div>
  );
}
