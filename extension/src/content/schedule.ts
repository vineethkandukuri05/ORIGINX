/**
 * Run fn at most once per `ms` after any number of kicks. Not a debounce: Gmail's page changes every few
 * milliseconds, so waiting for a quiet moment would mean never running at all.
 */
export function throttled(fn: () => void, ms: number): () => void {
  let pending = false;
  return () => {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; fn(); }, ms);
  };
}
