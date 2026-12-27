import { Loader2, Shield } from "lucide-react";
import { useState } from "react";
import { send } from "./send";

export function Onboarding({ onConnected }: { onConnected: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    setBusy(true);
    setError(null);
    const reply = await send<null>({ type: "auth/login" });
    setBusy(false);
    if (reply.ok) {
      onConnected();
    } else {
      setError(reply.error);
    }
  };

  return (
    <div className="flex min-h-[420px] flex-col justify-between p-6">
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 ring-1 ring-sky-400/30">
            <Shield className="h-5 w-5 text-sky-400" aria-hidden />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-wide text-slate-100">ORIGINX</h1>
            <p className="text-xs text-slate-400">Trace the origin. Expose the threat.</p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-slate-300">
          Connect your Gmail account to get automated security checks, phishing risk scores, and plain-English summaries right inside Gmail.
        </p>

        <div className="space-y-2 rounded-xl border border-navy-600 bg-navy-900 p-4 text-xs leading-relaxed text-slate-300">
          <h2 className="font-semibold uppercase tracking-wider text-slate-400">Privacy notice</h2>
          <p>
            ORIGINX requests read-only access to Gmail and sends the content of emails you authorise to your configured ORIGINX server for header verification, risk scoring, and optional AI summarisation.
          </p>
          <p className="text-slate-400">
            Only senders, subjects, a short preview line and scan results are saved; full email text and attachments are not. Your Google access token is encrypted on the ORIGINX server, and you can revoke access and delete all data anytime from Settings.
          </p>
        </div>

        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
      </div>

      <button
        type="button"
        onClick={connect}
        disabled={busy}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-navy-950 hover:bg-sky-400 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Connect Gmail
      </button>
    </div>
  );
}
