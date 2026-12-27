import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Request } from "../src/shared/messages";
import { Onboarding } from "../src/ui/Onboarding";
import { ScanActivity } from "../src/ui/ScanActivity";
import { Settings } from "../src/ui/Settings";
import { Overview } from "../src/ui/Overview";

const replies: Partial<Record<Request["type"], unknown>> = {};
const sendMessage = vi.fn(async (req: Request) => replies[req.type] ?? { ok: false, error: "unexpected" });

beforeEach(() => {
  sendMessage.mockClear();
  for (const k of Object.keys(replies)) delete replies[k as Request["type"]];
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
});

const STATUS = { total: 120, queued: 7, scanning: 1, done: 104, failed: 8, high: 5, critical: 2,
  last_sync_at: "2026-12-19T09:00:00+00:00", backfill: { listed: 120, total_estimate: 480, paused: false, finished: false } };
const ME = { email: "me@gmail.com", connected: true, auto_scan: true, scan_new: true };

it("onboarding shows the privacy notice before the connect button", () => {
  render(<Onboarding onConnected={() => {}} />);
  const notice = screen.getByText(/sends the content of emails you authorise/);
  const button = screen.getByRole("button", { name: /Connect Gmail/ });
  expect(notice.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("scan activity shows the backend's numbers", async () => {
  replies["scan/status"] = { ok: true, data: STATUS };
  render(<ScanActivity />);
  await act(async () => {});
  const stat = (label: string) => screen.getByText(label).closest("[data-stat]")?.querySelector("[data-value]")?.textContent;
  expect(stat("Processed")).toBe("112");
  expect(stat("Waiting")).toBe("8");
  expect(stat("Completed")).toBe("104");
  expect(stat("Failed")).toBe("8");
  expect(screen.getByText(/120 of about 480/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
});

it("scan activity shows an error, not zeros, when the server fails", async () => {
  replies["scan/status"] = { ok: false, error: "Can't reach the ORIGINX server. Is it running?" };
  const { container } = render(<ScanActivity />);
  await act(async () => {});
  expect(screen.getByText(/Can't reach the ORIGINX server/)).toBeTruthy();
  expect(container.querySelector("[data-value]")).toBeNull();
});

it("overview shows high and critical counts and connection", async () => {
  replies["scan/status"] = { ok: true, data: STATUS };
  replies["emails/latest"] = { ok: true, data: null };
  render(<Overview me={ME} onOpen={() => {}} />);
  await act(async () => {});
  expect(screen.getByText("me@gmail.com")).toBeTruthy();
  const stat = (label: string) => screen.getByText(label).closest("[data-stat]")?.querySelector("[data-value]")?.textContent;
  expect(stat("High risk")).toBe("5");
  expect(stat("Critical")).toBe("2");
  expect(screen.getByText(/No emails analysed yet/)).toBeTruthy();
});

it("delete my data needs a confirmation first", async () => {
  replies["account/delete"] = { ok: true, data: null };
  const signedOut = vi.fn();
  render(<Settings me={ME} onChange={() => {}} onSignedOut={signedOut} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete my data" }));
  expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "account/delete" }));
  fireEvent.click(screen.getByRole("button", { name: /Yes, delete everything/ }));
  await act(async () => {});
  expect(sendMessage).toHaveBeenCalledWith({ type: "account/delete" });
  expect(signedOut).toHaveBeenCalled();
});

it("settings toggles send updates", async () => {
  replies["settings/update"] = { ok: true, data: { ...ME, auto_scan: false } };
  const onChange = vi.fn();
  render(<Settings me={ME} onChange={onChange} onSignedOut={() => {}} />);
  fireEvent.click(screen.getByRole("switch", { name: /Automatic scanning/ }));
  await act(async () => {});
  expect(sendMessage).toHaveBeenCalledWith({ type: "settings/update", auto_scan: false });
  expect(onChange).toHaveBeenCalledWith({ ...ME, auto_scan: false });
});

// --- fixes found in review -------------------------------------------------
import { App } from "../src/ui/App";
import { EmailSecurity } from "../src/ui/EmailSecurity";

it("overview shows a disconnected account in red, with automatic scanning state", async () => {
  replies["scan/status"] = { ok: true, data: STATUS };
  replies["emails/latest"] = { ok: true, data: null };
  render(<Overview me={{ ...ME, connected: false, auto_scan: false }} onOpen={() => {}} />);
  await act(async () => {});
  const badge = screen.getByText("Disconnected").closest("span")!;
  expect(badge.className).toMatch(/red/);
  expect(badge.className).not.toMatch(/green/);
  expect(screen.getByText(/Automatic scanning: Off/)).toBeTruthy();
});

it("a revoked Gmail connection offers to reconnect", async () => {
  replies["me"] = { ok: true, data: { ...ME, connected: false } };
  replies["auth/login"] = { ok: true, data: null };
  render(<App surface="popup" />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Reconnect Gmail" }));
  await act(async () => {});
  expect(sendMessage).toHaveBeenCalledWith({ type: "auth/login" });
});

it("email list shows each email's date", async () => {
  replies["emails/list"] = { ok: true, data: { page: 1, has_more: false, items: [
    { gmail_id: "18c0000000000001", from_name: "A", from_addr: "a@x.com", subject: "Hi", sent_at: "2026-12-19T09:05:00+00:00", score: 3, risk_class: "SAFE", about: "Hello" },
  ] } };
  const { container } = render(<EmailSecurity onSelect={() => {}} />);
  await act(async () => {});
  expect(container.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-19T09:05:00+00:00");
});

it("scan activity refreshes itself", async () => {
  vi.useFakeTimers();
  try {
    replies["scan/status"] = { ok: true, data: STATUS };
    render(<ScanActivity />);
    await act(async () => {});
    const before = sendMessage.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(sendMessage.mock.calls.length).toBeGreaterThan(before);
  } finally {
    vi.useRealTimers();
  }
});

it("privacy notice says tokens are encrypted on the server", () => {
  render(<Onboarding onConnected={() => {}} />);
  expect(screen.getByText(/encrypted on the ORIGINX server/)).toBeTruthy();
  expect(screen.queryByText(/encrypted locally/)).toBeNull();
});

it("settings can start scanning existing emails", async () => {
  replies["scan/backfill"] = { ok: true, data: { listed: 0, total_estimate: 0, paused: false, finished: false } };
  render(<Settings me={ME} onChange={() => {}} onSignedOut={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Scan existing emails/ }));
  await act(async () => {});
  expect(sendMessage).toHaveBeenCalledWith({ type: "scan/backfill", action: "start" });
  expect(screen.getByText(/Scanning of existing emails started/)).toBeTruthy();
});

it("side panel never shows a late reply for a different email", async () => {
  let resolveA: (v: unknown) => void = () => {};
  const A = "18c00000000000aa", B = "18c00000000000bb";
  const detail = (score: number) => ({ ok: true, data: { status: "done", error: null, connected: true,
    email: { gmail_id: "x", from_name: null, from_addr: "a@x.com", subject: `subj ${score}`, sent_at: null },
    analysis: { score, risk_class: "SAFE", evidence: [], auth: { spf: "pass", dkim: "pass", dmarc: "pass" }, summary: null, recommended_action: "ok", analysed_at: null } } });
  sendMessage.mockImplementation(async (req: Request) => {
    if (req.type === "email/get" && req.gmailId === A) return new Promise((r) => { resolveA = r as (v: unknown) => void; });
    if (req.type === "email/get" && req.gmailId === B) return detail(11);
    return { ok: false, error: "unexpected" };
  });
  const { rerender } = render(<EmailSecurity selectedGmailId={A} onSelect={() => {}} />);
  rerender(<EmailSecurity selectedGmailId={B} onSelect={() => {}} />);
  await act(async () => {});
  await act(async () => { resolveA(detail(99)); });
  expect(screen.getByText("subj 11")).toBeTruthy();
  expect(screen.queryByText("subj 99")).toBeNull();
});
