import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeRisk, findRows, syncBadges, threadIdOf, _resetCache } from "../src/content/inbox";
import { isRequest } from "../src/shared/messages";

// Gmail's inbox row markup: the subject span carries the thread id.
const row = (attrs: string, subject = "Subject") =>
  `<tr class="zA"><td class="xY a4W"><div class="xS"><div class="xT"><div class="y6"><span class="bog"><span ${attrs}>${subject}</span></span></div><span class="y2">snippet</span></div></div></td></tr>`;
const inbox = (...rows: string[]) => { document.body.innerHTML = `<table><tbody>${rows.join("")}</tbody></table>`; };

const A = "18c0000000000aa1", B = "18c0000000000bb2";

beforeEach(() => { _resetCache(); document.body.innerHTML = ""; });

describe("threadIdOf", () => {
  it("reads the hex legacy id", () => {
    inbox(row(`data-thread-id="#thread-f:1" data-legacy-thread-id="${A}"`));
    expect(threadIdOf(document.querySelector("[data-thread-id]")!)).toBe(A);
  });
  it("converts the decimal id when the hex one is missing", () => {
    inbox(row(`data-thread-id="#thread-f:${BigInt("0x" + A)}"`));
    expect(threadIdOf(document.querySelector("[data-thread-id]")!)).toBe(A);
  });
  it("rejects anything else", () => {
    inbox(row(`data-thread-id="#thread-a:r-123" data-legacy-thread-id="<script>"`));
    expect(threadIdOf(document.querySelector("[data-thread-id]")!)).toBeNull();
  });
});

it("finds one entry per inbox row", () => {
  inbox(row(`data-legacy-thread-id="${A}"`), row(`data-legacy-thread-id="${B}"`), row(`data-legacy-thread-id="nope"`));
  expect(findRows(document).map((r) => r.threadId)).toEqual([A, B]);
});

describe("describeRisk", () => {
  it("says clearly when an email is suspicious, and why", () => {
    const d = describeRisk({ score: 70, risk_class: "HIGH", reasons: ["Asks for login details"] });
    expect(d.label).toBe("High");
    expect(d.lines[0]).toBe("Suspicious: High risk (70/100)");
    expect(d.lines).toContain("• Asks for login details");
  });
  it("says clearly when an email looks fine", () => {
    expect(describeRisk({ score: 0, risk_class: "SAFE", reasons: [] }).lines.slice(0, 2)).toEqual(["Not suspicious: Safe (0/100)", "No warning signs found."]);
  });
  it("explains an email that hasn't been checked", () => {
    const d = describeRisk(null);
    expect(d.label).toBe("Not scanned");
    expect(d.lines[0]).toMatch(/hasn't checked this email yet/);
  });
});

describe("syncBadges", () => {
  const load = vi.fn();
  beforeEach(() => load.mockReset().mockResolvedValue({ [A]: { score: 90, risk_class: "CRITICAL", reasons: ["DMARC check failed"] } }));

  it("adds one badge per row, once, using one request", async () => {
    inbox(row(`data-legacy-thread-id="${A}"`), row(`data-legacy-thread-id="${B}"`));
    await syncBadges(document, load, 0);
    await syncBadges(document, load, 1000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith([A, B]);
    const badges = [...document.querySelectorAll("[data-originx-badge]")];
    expect(badges.map((b) => b.getAttribute("aria-label")?.split("\n")[0])).toEqual(["Suspicious: Critical risk (90/100)", "ORIGINX hasn't checked this email yet."]);
  });

  it("refreshes after a minute so newly scanned emails get their badge", async () => {
    inbox(row(`data-legacy-thread-id="${B}"`));
    await syncBadges(document, load, 0);
    load.mockResolvedValue({ [B]: { score: 0, risk_class: "SAFE", reasons: [] } });
    await syncBadges(document, load, 61_000);
    expect(document.querySelectorAll("[data-originx-badge]")).toHaveLength(1);
    expect(document.querySelector("[data-originx-badge]")!.getAttribute("aria-label")).toMatch(/^Not suspicious/);
  });

  it("shows nothing when the server can't be reached or you're signed out", async () => {
    load.mockResolvedValue(null);
    inbox(row(`data-legacy-thread-id="${A}"`));
    await syncBadges(document, load, 0);
    expect(document.querySelector("[data-originx-badge]")).toBeNull();
  });

  it("shows the explanation when the pointer is on the badge", async () => {
    inbox(row(`data-legacy-thread-id="${A}"`));
    await syncBadges(document, load, 0);
    document.querySelector("[data-originx-badge]")!.dispatchEvent(new MouseEvent("mouseenter"));
    const tip = document.querySelector("[data-originx-tooltip]")!;
    expect(tip.shadowRoot!.textContent).toContain("Suspicious: Critical risk (90/100)");
    expect(tip.shadowRoot!.textContent).toContain("DMARC check failed");
    document.querySelector("[data-originx-badge]")!.dispatchEvent(new MouseEvent("mouseleave"));
    expect((tip as HTMLElement).style.display).toBe("none");
  });
});

it("content scripts may ask for at most 100 valid thread ids", () => {
  expect(isRequest({ type: "threads/get", threadIds: [A, B] })).toBe(true);
  expect(isRequest({ type: "threads/get", threadIds: [] })).toBe(false);
  expect(isRequest({ type: "threads/get", threadIds: ["x<y"] })).toBe(false);
  expect(isRequest({ type: "threads/get", threadIds: Array(101).fill(A) })).toBe(false);
});

describe("button beside the archive icon", () => {
  const withToolbar = (id: string) =>
    row(`data-legacy-thread-id="${id}"`).replace("</tr>", `<td class="bq4 xW"><ul class="bqY" role="toolbar"><li class="bqX brq">archive</li></ul></td></tr>`);
  const dots = () => [...document.querySelectorAll<HTMLElement>("[data-originx-dot]")];

  it("is green when safe, orange when slightly suspicious, red when suspicious, grey when not scanned", async () => {
    const ids = ["SAFE", "LOW", "MEDIUM", "HIGH", "CRITICAL"].map((c, i) => [c, `18c000000000000${i}`]);
    inbox(...ids.map(([, id]) => withToolbar(id)), withToolbar(B));
    await syncBadges(document, async () => Object.fromEntries(ids.map(([c, id]) => [id, { score: 1, risk_class: c as "SAFE", reasons: [] }])), 0);
    expect(dots().map((d) => d.dataset.level)).toEqual(["green", "orange", "orange", "red", "red", "grey"]);
  });

  it("sits just before archive, is added once, and explains itself on hover", async () => {
    inbox(withToolbar(A));
    const load = async () => ({ [A]: { score: 30, risk_class: "LOW" as const, reasons: ["Pressure to act fast"] } });
    await syncBadges(document, load, 0);
    await syncBadges(document, load, 1000);
    expect(dots()).toHaveLength(1);
    expect(dots()[0].nextElementSibling?.className).toBe("bqX brq");
    dots()[0].dispatchEvent(new MouseEvent("mouseenter"));
    expect(document.querySelector("[data-originx-tooltip]")!.shadowRoot!.textContent).toContain("Slightly suspicious: Low risk (30/100)");
  });
});
