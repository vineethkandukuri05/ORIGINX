import { Activity, LayoutDashboard, Loader2, Mail, Settings as SettingsIcon, Shield } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Me, Reply } from "../shared/types";
import { EmailSecurity } from "./EmailSecurity";
import { Onboarding } from "./Onboarding";
import { Overview, type Tab } from "./Overview";
import { ScanActivity } from "./ScanActivity";
import { send } from "./send";
import { Settings } from "./Settings";

const NAV: { id: Tab; label: string; Icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", Icon: LayoutDashboard },
  { id: "emails", label: "Emails", Icon: Mail },
  { id: "activity", label: "Activity", Icon: Activity },
  { id: "settings", label: "Settings", Icon: SettingsIcon },
];

function ReconnectBanner({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reconnect = async () => {
    setBusy(true);
    const r = await send<null>({ type: "auth/login" });
    setBusy(false);
    if (r.ok) onDone();
    else setError(r.error);
  };
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
      <p>ORIGINX lost access to your Gmail, so scanning has stopped. This happens if access was removed in your Google account.</p>
      {error && <p className="text-red-300">{error}</p>}
      <button type="button" onClick={reconnect} disabled={busy}
        className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-navy-950 hover:bg-sky-400 disabled:opacity-50">
        Reconnect Gmail
      </button>
    </div>
  );
}

export function App({ surface }: { surface: "popup" | "sidepanel" }) {
  const [me, setMe] = useState<Reply<Me> | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [selectedGmailId, setSelectedGmailId] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    setMe(await send<Me>({ type: "me" }));
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  useEffect(() => {
    if (surface !== "sidepanel" || typeof chrome === "undefined" || !chrome.storage?.session) return;
    chrome.storage.session.get("selectedGmailId").then((res) => {
      if (typeof res.selectedGmailId === "string" && res.selectedGmailId) {
        setSelectedGmailId(res.selectedGmailId);
        setTab("emails");
      }
    });
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "session" || !changes.selectedGmailId) return;
      const next = changes.selectedGmailId.newValue;
      if (typeof next === "string" && next) {
        setSelectedGmailId(next);
        setTab("emails");
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [surface]);

  // The Emails tab is as wide as Chrome allows a popup to be, comfortably, so each email fits on one line.
  const popupWidth = tab === "emails" && me?.ok ? "w-[760px]" : "w-[400px]";
  const shellClass = surface === "popup" ? `${popupWidth} min-h-[520px] bg-navy-950 text-slate-100` : "min-h-screen w-full bg-navy-950 text-slate-100";

  if (!me) {
    return (
      <div className={`${shellClass} flex items-center justify-center p-6`}>
        <Loader2 className="h-5 w-5 animate-spin text-sky-400" aria-label="Loading" />
      </div>
    );
  }

  if (!me.ok && me.authRequired) {
    return (
      <div className={shellClass}>
        <Onboarding onConnected={loadMe} />
      </div>
    );
  }

  if (!me.ok) {
    return (
      <div className={`${shellClass} space-y-4 p-6`}>
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-sky-400" aria-hidden />
          <span className="text-sm font-bold tracking-wider">ORIGINX</span>
        </div>
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{me.error}</p>
        <button
          type="button"
          onClick={loadMe}
          className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-navy-950 hover:bg-sky-400"
        >
          Retry
        </button>
      </div>
    );
  }

  const openTab = (next: Tab, gmailId?: string) => {
    setSelectedGmailId(gmailId ?? null);
    setTab(next);
  };

  return (
    <div className={`${shellClass} flex flex-col`}>
      <header className="border-b border-navy-700 bg-navy-900 px-4 pt-3">
        <div className="flex items-center gap-2 pb-2.5">
          <Shield className="h-4 w-4 text-sky-400" aria-hidden />
          <span className="text-xs font-bold uppercase tracking-[0.14em] text-slate-100">ORIGINX</span>
        </div>
        <nav className="flex gap-1" aria-label="Main navigation">
          {NAV.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => openTab(id)}
                className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "border-sky-400 text-sky-300"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 space-y-4 p-4">
        {!me.data.connected && <ReconnectBanner onDone={loadMe} />}
        {tab === "overview" && <Overview me={me.data} onOpen={openTab} />}
        {tab === "emails" && <EmailSecurity selectedGmailId={selectedGmailId} onSelect={setSelectedGmailId} />}
        {tab === "activity" && <ScanActivity />}
        {tab === "settings" && (
          <Settings
            me={me.data}
            onChange={(next) => setMe({ ok: true, data: next })}
            onSignedOut={() => {
              setTab("overview");
              setSelectedGmailId(null);
              setMe({ ok: false, error: "Sign in required", authRequired: true });
            }}
          />
        )}
      </main>
    </div>
  );
}
