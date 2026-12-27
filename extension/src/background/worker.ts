import { CONTENT_ALLOWED, isRequest, type Request } from "../shared/messages";
import type { Reply } from "../shared/types";
import { api, AuthError, BACKEND } from "./api";

async function login(): Promise<null> {
  const redirect = chrome.identity.getRedirectURL("cb");
  const url = `${BACKEND}/auth/google/start?redirect_uri=${encodeURIComponent(redirect)}`;
  const result = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  const token = result ? new URL(result).hash.match(/^#token=([\w-]+)$/)?.[1] : undefined;
  if (!token) throw new Error("Sign-in was cancelled or failed");
  await chrome.storage.local.set({ token });
  return null;
}

async function route(m: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (m.type) {
    case "auth/login":
      return login();
    case "auth/logout":
      await api("/auth/logout", { method: "POST" }).catch(() => undefined);
      await chrome.storage.local.remove("token");
      return null;
    case "me":
      return api("/me");
    case "settings/update":
      return api("/settings", { method: "PATCH", body: JSON.stringify({ auto_scan: m.auto_scan, scan_new: m.scan_new }) });
    case "scan/status":
      return api("/scan/status");
    case "scan/backfill":
      return api(`/scan/backfill/${m.action}`, { method: "POST" });
    case "emails/list": {
      const q = new URLSearchParams({ page: String(m.page) });
      if (m.risk) q.set("risk", m.risk);
      return api(`/emails?${q}`);
    }
    case "emails/latest":
      return api("/emails/latest");
    case "email/get":
      return api(`/emails/by-gmail-id/${m.gmailId}`);
    case "email/rescan":
      return api(`/emails/by-gmail-id/${m.gmailId}/rescan`, { method: "POST" });
    case "threads/get":
      return api("/emails/by-thread-ids", { method: "POST", body: JSON.stringify({ thread_ids: m.threadIds }) });
    case "account/delete":
      await api("/account", { method: "DELETE" });
      await chrome.storage.local.remove("token");
      return null;
    case "panel/open": {
      // open() first: it must run while Chrome still counts this as the user's click.
      const opening = sender.tab?.id !== undefined ? chrome.sidePanel.open({ tabId: sender.tab.id }) : Promise.resolve();
      await chrome.storage.session.set({ selectedGmailId: m.gmailId });
      await opening;
      return null;
    }
  }
}

export async function handle(msg: unknown, sender: chrome.runtime.MessageSender): Promise<Reply> {
  if (sender.id !== chrome.runtime.id || !isRequest(msg)) return { ok: false, error: "Invalid request" };
  if (sender.tab && !CONTENT_ALLOWED.has(msg.type)) return { ok: false, error: "Not allowed from a web page" };
  try {
    return { ok: true, data: await route(msg, sender) };
  } catch (e) {
    const error = e instanceof Error ? e.message : "Something went wrong";
    return e instanceof AuthError ? { ok: false, error, authRequired: true } : { ok: false, error };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse);
  return true; // keep the channel open for the async reply
});
