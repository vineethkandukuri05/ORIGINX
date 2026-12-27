import { GMAIL_ID } from "../shared/messages";

/** Gmail thread URLs end in a long opaque thread token: #inbox/FMfcg..., #label/Work/FMfcg..., #search/q/FMfcg... */
export function isThreadView(hash: string): boolean {
  const last = hash.split("/").pop() ?? "";
  return hash.includes("/") && /^[A-Za-z0-9]{16,}$/.test(last);
}

const shown = (el: Element) => el.getClientRects().length > 0;

/**
 * The message the user is reading: the last *expanded* message (its body `.a3s` is rendered) in the visible thread.
 * Gmail's `data-legacy-message-id` is the same hex id the Gmail API uses. Anything unexpected → null, never a guess.
 */
export function findOpenMessageId(doc: Document, isVisible: (el: Element) => boolean = shown): { id: string; el: Element } | null {
  const expanded = [...doc.querySelectorAll("[data-legacy-message-id]")].filter((el) => el.querySelector(".a3s") && isVisible(el));
  const el = expanded.at(-1);
  const id = el?.getAttribute("data-legacy-message-id") ?? "";
  return el && GMAIL_ID.test(id) ? { id, el } : null;
}
