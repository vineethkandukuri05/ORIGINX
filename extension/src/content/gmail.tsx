import { createRoot, type Root } from "react-dom/client";
import { Panel } from "../ui/Panel";
import { findOpenMessageId, isThreadView } from "./detect";
import { syncBadges, type ThreadRisk } from "./inbox";
import { throttled } from "./schedule";
import css from "./panel.css?inline";

let host: HTMLElement | null = null;
let root: Root | null = null;
let current: string | null = null;

function unmount() {
  root?.unmount();
  host?.remove();
  host = root = current = null;
}

let badging = false;
async function badges() {
  if (badging) return;
  badging = true;
  try {
    await syncBadges(document, async (threadIds) => {
      const r = await chrome.runtime.sendMessage({ type: "threads/get", threadIds });
      return r?.ok ? (r.data as Record<string, ThreadRisk>) : null;
    });
  } catch {
    // extension reloaded or worker unavailable: try again on the next change
  } finally {
    badging = false;
  }
}

function sync() {
  void badges();
  const found = isThreadView(location.hash) ? findOpenMessageId(document) : null;
  const body = found?.el.querySelector(".a3s");
  if (!found || !body?.parentElement) return unmount();
  if (found.id === current && host?.isConnected) return;
  unmount();
  host = document.createElement("div");
  host.style.margin = "8px 0 16px";
  const shadow = host.attachShadow({ mode: "closed" }); // Gmail's CSS and ours can't touch each other
  const style = document.createElement("style");
  style.textContent = css;
  const mountPoint = document.createElement("div");
  shadow.append(style, mountPoint);
  body.parentElement.insertBefore(host, body);
  current = found.id;
  root = createRoot(mountPoint);
  root.render(<Panel gmailId={found.id} />);
}

const schedule = throttled(sync, 300);

new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
window.addEventListener("hashchange", schedule);
window.setInterval(schedule, 60_000); // pick up emails scanned since the inbox was drawn
schedule();
