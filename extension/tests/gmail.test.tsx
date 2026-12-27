import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findOpenMessageId, isThreadView } from "../src/content/detect";
import { AnalysisDetail } from "../src/ui/AnalysisDetail";
import { Panel } from "../src/ui/Panel";
import type { EmailDetail } from "../src/shared/types";

const visible = () => true;

function thread(...msgs: { id?: string; expanded: boolean }[]) {
  document.body.innerHTML = msgs
    .map((m) => `<div class="adn" ${m.id ? `data-legacy-message-id="${m.id}"` : ""}>${m.expanded ? '<div class="a3s">body</div>' : ""}</div>`)
    .join("");
  return document;
}

describe("findOpenMessageId", () => {
  it("returns the last expanded message in a thread", () => {
    const doc = thread({ id: "18c0000000000001", expanded: true }, { id: "18c0000000000002", expanded: true }, { id: "18c0000000000003", expanded: false });
    expect(findOpenMessageId(doc, visible)?.id).toBe("18c0000000000002");
  });

  it("returns null without the attribute", () => {
    expect(findOpenMessageId(thread({ expanded: true }), visible)).toBeNull();
  });

  it("returns null for a non-hex id", () => {
    expect(findOpenMessageId(thread({ id: "zzz", expanded: true }), visible)).toBeNull();
  });

  it("ignores hidden messages", () => {
    expect(findOpenMessageId(thread({ id: "18c0000000000001", expanded: true }), () => false)).toBeNull();
  });
});

it("thread view detection from the URL hash", () => {
  expect(isThreadView("#inbox/FMfcgzQbfLZvXqTkpqlWbbMhtJxNxmJc")).toBe(true);
  expect(isThreadView("#label/Work/FMfcgzQbfLZvXqTkpqlWbbMhtJxNxmJc")).toBe(true);
  expect(isThreadView("#inbox")).toBe(false);
  expect(isThreadView("#search/invoice")).toBe(false);
});

const DONE: EmailDetail = {
  status: "done",
  connected: true,
  error: null,
  email: { gmail_id: "18c0000000000001", from_name: "<b>x</b>", from_addr: "a@evil.com", subject: '<img src=x onerror="alert(1)">', sent_at: null },
  analysis: {
    score: 87, risk_class: "CRITICAL",
    evidence: [{ code: "REPLY_TO_MISMATCH", title: "Replies go somewhere else", evidence: "Replies go to <script>.net", weight: 25, hard: false }],
    auth: { spf: "pass", dkim: "fail", dmarc: "unavailable" },
    summary: { about: "Asks for an urgent payment.", sender_wants: "Pay now", key_info: [{ kind: "amount", value: "$48,500" }],
      action_needed: "pay", action_detail: "Wire money", security_concerns: ["Urgent payment"], risk: 90, uncertain: false },
    recommended_action: "Do not reply, pay or click links until you verify the sender through a channel you already trust.",
    analysed_at: null,
  },
};

describe("AnalysisDetail", () => {
  it("renders email-controlled text as text, never HTML", () => {
    const { container } = render(<AnalysisDetail detail={DONE} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeTruthy();
  });

  it("shows unavailable auth checks distinctly from failed ones", () => {
    render(<AnalysisDetail detail={DONE} showTechnical />);
    expect(screen.getByText("Unavailable")).toBeTruthy();
    expect(screen.getByText("Fail")).toBeTruthy();
  });

  it("says when the AI summary is unavailable instead of inventing one", () => {
    render(<AnalysisDetail detail={{ ...DONE, analysis: { ...DONE.analysis!, summary: null } }} />);
    expect(screen.getByText(/AI summary unavailable/)).toBeTruthy();
  });
});

describe("Panel", () => {
  const sendMessage = vi.fn();
  beforeEach(() => {
    sendMessage.mockReset();
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
  });

  it("queued email shows status and no score", async () => {
    sendMessage.mockResolvedValue({ ok: true, data: { status: "queued", error: null, email: null, analysis: null, connected: true } });
    const { container } = render(<Panel gmailId="18c0000000000001" />);
    await act(async () => {});
    expect(screen.getByText(/Waiting to be scanned/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/\d+\s*\/\s*100/);
  });

  it("done email shows the score prominently", async () => {
    sendMessage.mockResolvedValue({ ok: true, data: DONE });
    render(<Panel gmailId="18c0000000000001" />);
    await act(async () => {});
    expect(screen.getByText("87")).toBeTruthy();
    expect(screen.getByText("Critical risk")).toBeTruthy();
  });

  it("asks to connect when signed out", async () => {
    sendMessage.mockResolvedValue({ ok: false, error: "Connect Gmail to start", authRequired: true });
    render(<Panel gmailId="18c0000000000001" />);
    await act(async () => {});
    expect(screen.getByText(/ORIGINX toolbar button/)).toBeTruthy();
  });

  it("failed email shows the reason and a rescan button", async () => {
    sendMessage.mockResolvedValue({ ok: true, data: { status: "failed", error: "Not found in your mailbox", email: null, analysis: null, connected: true } });
    render(<Panel gmailId="18c0000000000001" />);
    await act(async () => {});
    expect(screen.getByText("Not found in your mailbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Rescan/ })).toBeTruthy();
  });
});

it("panel says Gmail access was lost instead of waiting forever", async () => {
  const sendMessage = vi.fn().mockResolvedValue({ ok: true, data: { status: "queued", error: null, email: null, analysis: null, connected: false } });
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
  render(<Panel gmailId="18c0000000000001" />);
  await act(async () => {});
  expect(screen.getByText(/lost access to your Gmail/)).toBeTruthy();
  expect(screen.queryByText(/Waiting to be scanned/)).toBeNull();
});
