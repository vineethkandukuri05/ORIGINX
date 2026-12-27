import { beforeEach, describe, expect, it, vi } from "vitest";

const store: Record<string, unknown> = {};
const session: Record<string, unknown> = {};
const sidePanelOpen = vi.fn(() => Promise.resolve());
const launchWebAuthFlow = vi.fn();

vi.stubGlobal("chrome", {
  runtime: { id: "ext-id", onMessage: { addListener: vi.fn() }, getURL: (p: string) => `chrome-extension://ext-id/${p}` },
  storage: {
    local: {
      get: async (k: string) => ({ [k]: store[k] }),
      set: async (o: Record<string, unknown>) => Object.assign(store, o),
      remove: async (k: string) => { delete store[k]; },
    },
    session: { set: async (o: Record<string, unknown>) => Object.assign(session, o) },
  },
  identity: { launchWebAuthFlow, getRedirectURL: (p: string) => `https://ext-id.chromiumapp.org/${p}` },
  sidePanel: { open: sidePanelOpen },
});

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { handle } = await import("../src/background/worker");

const POPUP = { id: "ext-id" } as chrome.runtime.MessageSender;
const CONTENT = { id: "ext-id", tab: { id: 7 } } as chrome.runtime.MessageSender;
const GID = "18c0000000000aaa";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  fetchMock.mockReset();
  for (const k of Object.keys(store)) delete store[k];
  store.token = "tok";
});

describe("handle", () => {
  it("rejects invalid messages without calling the backend", async () => {
    expect(await handle({ type: "email/get", gmailId: "x<y" }, POPUP)).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects messages from other extensions", async () => {
    expect(await handle({ type: "me" }, { id: "other" } as chrome.runtime.MessageSender)).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not let Gmail pages delete the account", async () => {
    expect(await handle({ type: "account/delete" }, CONTENT)).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gets an email by id with the bearer token", async () => {
    fetchMock.mockResolvedValue(json({ status: "queued", error: null, email: null, analysis: null }));
    const r = await handle({ type: "email/get", gmailId: GID }, CONTENT);
    expect(r).toEqual({ ok: true, data: { status: "queued", error: null, email: null, analysis: null } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`http://localhost:8000/emails/by-gmail-id/${GID}`);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("builds list query strings", async () => {
    fetchMock.mockResolvedValue(json({ items: [], page: 2, has_more: false }));
    await handle({ type: "emails/list", page: 2, risk: "HIGH" }, POPUP);
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8000/emails?page=2&risk=HIGH");
  });

  it("401 clears the token and asks for sign-in", async () => {
    fetchMock.mockResolvedValue(json({ detail: "Session expired" }, 401));
    expect(await handle({ type: "me" }, POPUP)).toEqual({ ok: false, error: "Session expired", authRequired: true });
    expect(store.token).toBeUndefined();
  });

  it("no token means sign-in required, no request", async () => {
    delete store.token;
    expect(await handle({ type: "me" }, POPUP)).toMatchObject({ ok: false, authRequired: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("backend errors surface their detail", async () => {
    fetchMock.mockResolvedValue(json({ detail: "No mailbox scan has been started" }, 404));
    expect(await handle({ type: "scan/backfill", action: "resume" }, POPUP)).toEqual({ ok: false, error: "No mailbox scan has been started" });
  });

  it("network failure is reported, not thrown", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await handle({ type: "scan/status" }, POPUP)).toMatchObject({ ok: false, error: expect.stringContaining("ORIGINX server") });
  });

  it("login stores the token from the redirect fragment", async () => {
    delete store.token;
    launchWebAuthFlow.mockResolvedValue("https://ext-id.chromiumapp.org/cb#token=new-token");
    expect(await handle({ type: "auth/login" }, POPUP)).toEqual({ ok: true, data: null });
    expect(store.token).toBe("new-token");
    expect(launchWebAuthFlow.mock.calls[0][0]).toEqual({
      url: "http://localhost:8000/auth/google/start?redirect_uri=https%3A%2F%2Fext-id.chromiumapp.org%2Fcb",
      interactive: true,
    });
  });

  it("delete account clears the token", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await handle({ type: "account/delete" }, POPUP)).toEqual({ ok: true, data: null });
    expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
    expect(store.token).toBeUndefined();
  });

  it("panel/open opens the side panel on the sender tab and remembers the email", async () => {
    expect(await handle({ type: "panel/open", gmailId: GID }, CONTENT)).toEqual({ ok: true, data: null });
    expect(sidePanelOpen).toHaveBeenCalledWith({ tabId: 7 });
    expect(session.selectedGmailId).toBe(GID);
  });
});
