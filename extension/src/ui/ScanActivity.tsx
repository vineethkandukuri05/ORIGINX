import { Loader2, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Reply, ScanStatus } from "../shared/types";
import { send } from "./send";

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div data-stat className="rounded-xl border border-navy-700 bg-navy-900 p-3">
      <div data-value className="text-2xl font-bold tabular-nums leading-none text-slate-100">{value}</div>
      <div className="mt-1.5 text-xs font-medium text-slate-400">{label}</div>
    </div>
  );
}

export function ScanActivity() {
  const [reply, setReply] = useState<Reply<ScanStatus> | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setReply(await send<ScanStatus>({ type: "scan/status" }));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const backfillAction = async (action: "start" | "pause" | "resume") => {
    setBusy(true);
    await send({ type: "scan/backfill", action });
    await load();
    setBusy(false);
  };

  if (!reply) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading scan activity…
      </div>
    );
  }

  if (!reply.ok) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
        {reply.error}
      </div>
    );
  }

  const s = reply.data;
  const processed = s.done + s.failed;
  const waiting = s.queued + s.scanning;
  const bf = s.backfill;
  const pct = bf && bf.total_estimate > 0 ? Math.min(100, Math.round((bf.listed / bf.total_estimate) * 100)) : 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Processed" value={processed} />
        <Stat label="Waiting" value={waiting} />
        <Stat label="Completed" value={s.done} />
        <Stat label="Failed" value={s.failed} />
      </div>

      <section className="space-y-3 rounded-xl border border-navy-700 bg-navy-900 p-4">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Existing emails</h2>

        {!bf ? (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-slate-300">
              Scan older messages in your inbox. You can pause and resume at any time.
            </p>
            <button
              type="button"
              onClick={() => backfillAction("start")}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-navy-950 hover:bg-sky-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" aria-hidden />
              Scan existing emails
            </button>
          </div>
        ) : bf.finished ? (
          <p className="text-sm text-green-300">All existing emails queued ({bf.listed} listed).</p>
        ) : (
          <div className="space-y-2.5">
            <p className="text-sm text-slate-200">
              {bf.listed} of about {bf.total_estimate} emails listed
            </p>
            <div className="h-2 w-full overflow-hidden rounded-full bg-navy-950">
              <div className="h-full rounded-full bg-sky-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="flex gap-2">
              {bf.paused ? (
                <button
                  type="button"
                  onClick={() => backfillAction("resume")}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-navy-950 hover:bg-sky-400 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden />
                  Resume
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => backfillAction("pause")}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-navy-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-navy-800 disabled:opacity-50"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden />
                  Pause
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <p className="text-xs text-slate-400">
        Last synced: {s.last_sync_at ? new Date(s.last_sync_at).toLocaleString() : "Never"}
      </p>
    </div>
  );
}
