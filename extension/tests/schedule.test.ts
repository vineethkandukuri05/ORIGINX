import { afterEach, expect, it, vi } from "vitest";
import { throttled } from "../src/content/schedule";

afterEach(() => vi.useRealTimers());

it("still runs while the page never stops changing (real Gmail)", () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const kick = throttled(fn, 300);
  for (let t = 0; t < 2000; t += 50) { kick(); vi.advanceTimersByTime(50); }
  expect(fn.mock.calls.length).toBeGreaterThanOrEqual(5);
});

it("collapses a burst of changes into one run", () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const kick = throttled(fn, 300);
  kick(); kick(); kick();
  vi.advanceTimersByTime(300);
  expect(fn).toHaveBeenCalledTimes(1);
});
