import { LogOut, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Me } from "../shared/types";
import { send } from "./send";

function Toggle({
  label,
  description,
  checked,
  disabled,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <div className="space-y-0.5">
        <span className="text-sm font-medium text-slate-100">{label}</span>
        <p className="text-xs text-slate-400">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-50 ${
          checked ? "bg-sky-500" : "bg-navy-600"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
            checked ? "translate-x-4" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

export function Settings({
  me,
  onChange,
  onSignedOut,
}: {
  me: Me;
  onChange: (next: Me) => void;
  onSignedOut: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const scanExisting = async () => {
    setBusy(true);
    setError(null);
    const reply = await send({ type: "scan/backfill", action: "start" });
    setBusy(false);
    if (reply.ok) setNotice("Scanning of existing emails started. Follow progress in Scan Activity.");
    else setError(reply.error);
  };

  const update = async (patch: { auto_scan?: boolean; scan_new?: boolean }) => {
    setBusy(true);
    setError(null);
    const reply = await send<Me>({ type: "settings/update", ...patch });
    setBusy(false);
    if (reply.ok) onChange(reply.data);
    else setError(reply.error);
  };

  const signOut = async () => {
    setBusy(true);
    await send<null>({ type: "auth/logout" });
    setBusy(false);
    onSignedOut();
  };

  const deleteAll = async () => {
    setBusy(true);
    setError(null);
    const reply = await send<null>({ type: "account/delete" });
    setBusy(false);
    if (reply.ok) onSignedOut();
    else setError(reply.error);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-navy-700 bg-navy-900 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Account</p>
        <p className="mt-1 truncate text-sm font-medium text-slate-100">{me.email}</p>
        <button
          type="button"
          onClick={signOut}
          disabled={busy}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-navy-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-navy-800 disabled:opacity-50"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden />
          Sign out
        </button>
      </div>

      <div className="divide-y divide-navy-700 rounded-xl border border-navy-700 bg-navy-900 px-4">
        <Toggle
          label="Automatic scanning"
          description="Check for new mail and keep scanning existing mail in the background."
          checked={me.auto_scan}
          disabled={busy}
          onToggle={() => update({ auto_scan: !me.auto_scan })}
        />
        <Toggle
          label="Scan new emails"
          description="Check Gmail for newly received messages every 60 seconds."
          checked={me.scan_new}
          disabled={busy}
          onToggle={() => update({ scan_new: !me.scan_new })}
        />
      </div>

      <div className="rounded-xl border border-navy-700 bg-navy-900 p-4">
        <p className="text-sm font-medium text-slate-100">Existing emails</p>
        <p className="mt-0.5 text-xs text-slate-400">Scan the messages already in your mailbox. Pause or resume it in Scan Activity.</p>
        <button type="button" onClick={scanExisting} disabled={busy}
          className="mt-3 rounded-lg border border-navy-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-navy-800 disabled:opacity-50">
          Scan existing emails
        </button>
        {notice && <p className="mt-2 text-xs text-green-300">{notice}</p>}
      </div>

      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}

      <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-red-300">Privacy &amp; data</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">
          Revoke Gmail access and permanently delete all stored analysis results and tokens from the ORIGINX server.
        </p>

        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={busy}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Delete my data
          </button>
        ) : (
          <div className="mt-3 space-y-2 rounded-lg border border-red-500/40 bg-navy-950/70 p-3">
            <p className="text-xs font-medium text-red-200">
              This will revoke Google access and delete all your ORIGINX data. Continue?
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={deleteAll}
                disabled={busy}
                className="rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-400 disabled:opacity-50"
              >
                Yes, delete everything
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={busy}
                className="rounded-lg border border-navy-600 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-navy-800"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
