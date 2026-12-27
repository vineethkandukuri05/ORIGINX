import { GMAIL_ID } from "../shared/messages";
import { riskStyle } from "../shared/risk";
import type { RiskClass } from "../shared/types";

export interface ThreadRisk { score: number; risk_class: RiskClass; reasons: string[] }
export type LoadThreads = (ids: string[]) => Promise<Record<string, ThreadRisk> | null>;

const REFRESH_MS = 60_000;
// The inbox uses three plain levels; the full five-level score is in the hover text and the email's own panel.
const LEVELS = {
  green: { color: "#16a34a", mark: "✓", verdict: "Not suspicious" },
  orange: { color: "#ea580c", mark: "!", verdict: "Slightly suspicious" },
  red: { color: "#dc2626", mark: "✕", verdict: "Suspicious" },
  grey: { color: "#64748b", mark: "?", verdict: "" },
};
type Level = keyof typeof LEVELS;
const LEVEL_OF: Record<RiskClass, Level> = { SAFE: "green", LOW: "orange", MEDIUM: "orange", HIGH: "red", CRITICAL: "red" };

/** Gmail puts the thread id on each inbox row's subject: hex in data-legacy-thread-id, decimal in data-thread-id. */
export function threadIdOf(el: Element): string | null {
  const hex = el.getAttribute("data-legacy-thread-id");
  if (hex && GMAIL_ID.test(hex)) return hex;
  const dec = el.getAttribute("data-thread-id")?.match(/^#thread-f:(\d{1,20})$/)?.[1];
  const id = dec ? BigInt(dec).toString(16) : "";
  return GMAIL_ID.test(id) ? id : null;
}

export function findRows(doc: Document): { threadId: string; el: Element }[] {
  return [...doc.querySelectorAll("tr.zA [data-thread-id], tr.zA [data-legacy-thread-id]")]
    .map((el) => ({ threadId: threadIdOf(el), el }))
    .filter((r): r is { threadId: string; el: Element } => r.threadId !== null);
}

export function describeRisk(r: ThreadRisk | null): { label: string; level: Level; color: string; lines: string[] } {
  if (!r) {
    return { label: "Not scanned", level: "grey", color: LEVELS.grey.color, lines: [
      "ORIGINX hasn't checked this email yet.",
      "Open it to check it now, or use \"Scan existing emails\" in ORIGINX Settings.",
    ] };
  }
  const s = riskStyle(r.risk_class);
  const level = LEVEL_OF[r.risk_class];
  return {
    label: s.label.split(" ")[0],
    level,
    color: LEVELS[level].color,
    lines: [
      `${LEVELS[level].verdict}: ${s.label} (${r.score}/100)`,
      ...(r.reasons.length ? r.reasons.map((x) => `• ${x}`) : ["No warning signs found."]),
      "Open the email for the full analysis.",
    ],
  };
}

// One tooltip for the whole page, fixed-positioned so Gmail's clipped table cells can't cut it off.
let tip: HTMLElement | null = null;
function tooltip(): HTMLElement {
  if (tip?.isConnected) return tip;
  tip = document.createElement("div");
  tip.setAttribute("data-originx-tooltip", "");
  Object.assign(tip.style, { position: "fixed", zIndex: "2147483647", display: "none", pointerEvents: "none" });
  tip.attachShadow({ mode: "open" });
  document.body.append(tip);
  return tip;
}

function showTip(anchor: Element, d: ReturnType<typeof describeRisk>) {
  const t = tooltip();
  const box = document.createElement("div");
  box.style.cssText = `font:13px/1.45 Arial,sans-serif;color:#e2e8f0;background:#0b1220;border:1px solid ${d.color};
    border-radius:8px;padding:8px 10px;max-width:320px;box-shadow:0 6px 20px rgba(0,0,0,.35);white-space:pre-line`;
  const [first, ...rest] = d.lines;
  const head = document.createElement("div");
  head.style.cssText = `font-weight:700;color:${d.color};margin-bottom:2px`;
  head.textContent = first; // textContent only: reasons are fixed strings, but never render as HTML
  const body = document.createElement("div");
  body.textContent = rest.join("\n");
  box.append(head, body);
  t.shadowRoot!.replaceChildren(box);
  const r = anchor.getBoundingClientRect();
  Object.assign(t.style, { display: "block", left: `${Math.max(8, Math.min(r.left, innerWidth - 360))}px`, top: `${r.bottom + 6}px` });
}

const hideTip = () => { if (tip) tip.style.display = "none"; };

/** Put one marker at the start of `cell`, replacing it only when the result changed. */
function place(cell: Element, attr: string, tag: string, threadId: string, risk: ThreadRisk | null, css: string, pillCss: (color: string) => string, mark?: boolean) {
  const key = `${threadId}:${risk ? `${risk.risk_class}${risk.score}` : "none"}`;
  const old = cell.querySelector(`:scope > [${attr}]`);
  if (old?.getAttribute("data-key") === key) return;
  old?.remove();

  const d = describeRisk(risk);
  const host = document.createElement(tag);
  host.setAttribute(attr, "");
  host.dataset.level = d.level;
  host.setAttribute("data-key", key);
  host.setAttribute("role", "img");
  host.setAttribute("aria-label", d.lines.join("\n"));
  host.style.cssText = css;
  const pill = document.createElement("span");
  pill.style.cssText = pillCss(d.color);
  pill.textContent = mark ? LEVELS[d.level].mark : d.label;
  host.append(pill);
  host.addEventListener("mouseenter", () => showTip(host, d));
  host.addEventListener("mouseleave", hideTip);
  cell.insertBefore(host, cell.firstChild);
}

function placeMarkers(el: Element, threadId: string, risk: ThreadRisk | null) {
  place(el.closest(".xT") ?? el.parentElement!, "data-originx-badge", "span", threadId, risk,
    "display:inline-flex;align-items:center;margin-right:8px;flex:none",
    (c) => `font:600 11px/16px Arial,sans-serif;color:${c};border:1px solid ${c};border-radius:999px;padding:0 7px;white-space:nowrap;cursor:help;background:${c}1a`);
  // Gmail's hover buttons (archive, delete, ...); it may only exist while the pointer is on the row.
  const toolbar = el.closest("tr.zA")?.querySelector('ul[role="toolbar"], ul.bqY');
  if (toolbar) {
    place(toolbar, "data-originx-dot", "li", threadId, risk,
      "display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;list-style:none;flex:none;vertical-align:middle",
      (c) => `font:700 13px/20px Arial,sans-serif;width:20px;height:20px;text-align:center;color:#fff;background:${c};border-radius:50%;cursor:help`, true);
  }
}

const cache = new Map<string, { at: number; risk: ThreadRisk | null }>();
export const _resetCache = () => cache.clear();

/** Badge every inbox row. Asks the server only for threads it hasn't asked about in the last minute. */
export async function syncBadges(doc: Document, load: LoadThreads, now = Date.now()) {
  const rows = findRows(doc);
  const stale = [...new Set(rows.map((r) => r.threadId))]
    .filter((id) => { const c = cache.get(id); return !c || now - c.at > REFRESH_MS; })
    .slice(0, 100);
  if (stale.length) {
    const got = await load(stale);
    if (!got) return; // signed out or server down: show nothing rather than a wrong "not scanned"
    for (const id of stale) cache.set(id, { at: now, risk: got[id] ?? null });
  }
  for (const r of rows) {
    const c = cache.get(r.threadId);
    if (c) placeMarkers(r.el, r.threadId, c.risk);
  }
}
