import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EmailSecurity, mailDate } from "../src/ui/EmailSecurity";

const item = (n: number, over = {}) => ({ gmail_id: `18c00000000000${10 + n}`, from_name: "Team Unstop", from_addr: "noreply@unstop.news",
  subject: `Subject ${n}`, sent_at: "2026-12-19T09:05:00+00:00", score: 3, risk_class: "SAFE", about: "You are eligible", ...over });
const sendMessage = vi.fn();

beforeEach(() => {
  sendMessage.mockReset();
  sendMessage.mockResolvedValue({ ok: true, data: { page: 1, has_more: true, items: [item(1), item(2, { risk_class: "HIGH", score: 70, from_name: null })] } });
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("rows read like an inbox and say the risk in words", async () => {
  const onSelect = vi.fn();
  render(<EmailSecurity onSelect={onSelect} />);
  await act(async () => {});
  const [safe, risky] = screen.getAllByRole("listitem").map((li) => li.querySelector("button")!);
  expect(safe.textContent).toMatch(/Safe.*Team Unstop.*Subject 1.*You are eligible/);
  expect(risky.textContent).toMatch(/High risk.*noreply@unstop\.news.*Subject 2/);
  fireEvent.click(risky);
  expect(onSelect).toHaveBeenCalledWith("18c0000000000012");
});

it("toolbar shows the range, refreshes and turns pages", async () => {
  render(<EmailSecurity onSelect={() => {}} />);
  await act(async () => {});
  expect(screen.getByText("1–2")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Newer emails" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await act(async () => {});
  expect(sendMessage).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Older emails" }));
  await act(async () => {});
  expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "emails/list", page: 2 }));
});

it("dates look like Gmail's: time today, day this year, full date before", () => {
  const now = new Date(2026, 11, 27, 13, 0);
  expect(mailDate(new Date(2026, 11, 27, 9, 39).toISOString(), now)).toBe("9:39 AM");
  expect(mailDate(new Date(2026, 11, 26, 9, 39).toISOString(), now)).toBe("Dec 26");
  expect(mailDate(new Date(2025, 11, 27, 9, 39).toISOString(), now)).toBe("12/27/25");
});
