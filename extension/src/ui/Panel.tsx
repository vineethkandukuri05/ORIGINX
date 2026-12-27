import { ExternalLink, Loader2, RefreshCw, Shield } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { EmailDetail, Reply } from "../shared/types";
import { AnalysisDetail } from "./AnalysisDetail";
import { send } from "./send";

const POLL_MS = 5000;
const STATUS_TEXT = { queued: "Waiting to be scanned…", scanning: "Scanning this email…" } as const;

export function Panel({ gmailId }: { gmailId: string }) {
  const [reply, setReply] = useState<Reply<EmailDetail> | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setReply(await send<EmailDetail>({ type: "email/get", gmailId })), [gmailId]);

  useEffect(() => {
    setReply(null);
    load();
  }, [load]);

  const status = reply?.ok ? reply.data.status : null;
  useEffect(() => {
    if ((status !== "queued" && status !== "scanning") || (reply?.ok && !reply.data.connected)) return;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [status, load]);

  const rescan = async () => {
    setBusy(true);
    setReply(await send<EmailDetail>({ type: "email/rescan", gmailId }));
    setBusy(false);
  };

  let body: React.ReactNode;
  if (!reply) body = <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Checking…</p>;
  else if (!reply.ok && reply.authRequired) body = <p className="text-sm text-slate-300">Connect Gmail from the ORIGINX toolbar button to see security results here.</p>;
  else if (!reply.ok) body = <p className="text-sm text-red-300">{reply.error}</p>;
  else if (reply.data.status === "done") body = <AnalysisDetail detail={reply.data} compact />;
  else if (!reply.data.connected)
    body = <p className="text-sm text-red-300">ORIGINX lost access to your Gmail, so this email can't be scanned. Reconnect from the ORIGINX toolbar button.</p>;
  else if (reply.data.status === "failed")
    body = <div className="space-y-1 text-sm"><p className="text-slate-300">This email couldn't be analysed.</p><p className="text-red-300">{reply.data.error}</p></div>;
  else body = <p className="flex items-center gap-2 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{STATUS_TEXT[reply.data.status]}</p>;

  const done = reply?.ok && reply.data.status === "done";
  const canRescan = reply?.ok && (reply.data.status === "done" || reply.data.status === "failed");

  return (
    <div className="rounded-xl border border-navy-600 bg-navy-900 p-4 font-sans text-slate-100 shadow-lg">
      <div className="mb-3 flex items-center gap-2">
        <Shield className="h-4 w-4 text-sky-400" aria-hidden />
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">ORIGINX Email Security</span>
      </div>
      {body}
      {(done || canRescan) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {done && (
            <button type="button" onClick={() => send({ type: "panel/open", gmailId })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-navy-950 hover:bg-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />View full analysis
            </button>
          )}
          {canRescan && (
            <button type="button" onClick={rescan} disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-navy-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-navy-800 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden />Rescan email
            </button>
          )}
        </div>
      )}
    </div>
  );
}
