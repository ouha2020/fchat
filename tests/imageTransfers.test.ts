import { describe, expect, it, vi } from "vitest";
import { subscribeImage } from "@/lib/imageTransfers";

function view() {
  return { progress: vi.fn(), complete: vi.fn() };
}

describe("bounded image transfers", () => {
  it("shares work, releases subscribers separately and retries after a failure", async () => {
    const first = view(), second = view();
    const load = vi.fn(async (_signal: AbortSignal, progress: (n: number) => void) => {
      await Promise.resolve();
      progress(0.5);
      throw new Error("unavailable");
    });
    const leave = subscribeImage("one", load, first);
    subscribeImage("one", load, second);
    leave();
    await vi.waitFor(() => expect(second.complete).toHaveBeenCalledWith(null));
    expect(load).toHaveBeenCalledTimes(1);
    expect(first.progress).not.toHaveBeenCalled();
    expect(first.complete).not.toHaveBeenCalled();
    expect(second.progress).toHaveBeenCalledWith(0.5);
    subscribeImage("one", async () => "retry", first);
    await vi.waitFor(() => expect(first.complete).toHaveBeenCalledWith("retry"));
  });

  it("bounds active requests and skips cancelled queued work", async () => {
    const signals: AbortSignal[] = [];
    const load = (signal: AbortSignal) => new Promise<null>(resolve => {
      signals.push(signal);
      signal.addEventListener("abort", () => resolve(null), { once: true });
    });
    const stop = Array.from({ length: 6 }, (_, i) => subscribeImage(String(i), load, view()));
    expect(signals).toHaveLength(4);
    stop[4]();
    stop[0]();
    await vi.waitFor(() => expect(signals).toHaveLength(5));
    stop.forEach(release => release());
    expect(signals.every(s => s.aborted)).toBe(true);
  });
});
