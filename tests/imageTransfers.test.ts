import { describe, expect, it, vi } from "vitest";
import { subscribeImage } from "@/lib/imageTransfers";

function view() {
  return { progress: vi.fn(), complete: vi.fn() };
}

describe("bounded image transfers", () => {
  it("releases a cancelled slot even when a cache lookup cannot be aborted", async () => {
    const ignored = view();
    const active = view();
    let finish!: (value: string) => void;
    let report!: (value: number) => void;
    const stalled = new Promise<string>(resolve => { finish = resolve; });
    const stops = Array.from({ length: 4 }, (_, i) => subscribeImage("stalled-" + i, (_, progress) => {
      if (!i) report = progress;
      return stalled;
    }, ignored));
    const load = vi.fn(async () => "next");
    subscribeImage("next", load, active);
    expect(load).not.toHaveBeenCalled();
    try {
      stops[0]();
      await vi.waitFor(() => expect(active.complete).toHaveBeenCalledWith("next"));
      report(0.9);
    } finally {
      stops.forEach(stop => stop());
      finish("late");
    }
    await Promise.resolve();
    expect(ignored.progress).not.toHaveBeenCalled();
    expect(ignored.complete).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledOnce();
  });

  it("times out four unresponsive loads and pumps the next image without a stale completion", async () => {
    vi.useFakeTimers();
    try {
      const subscribers = Array.from({ length: 4 }, view);
      const waiting = view();
      let finish!: (value: string) => void;
      const stalled = new Promise<string>(resolve => { finish = resolve; });
      subscribers.forEach((subscriber, i) => subscribeImage("timeout-" + i, () => stalled, subscriber));
      subscribeImage("ready", async () => "ready", waiting);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(waiting.complete).toHaveBeenCalledExactlyOnceWith("ready");
      finish("late");
      await vi.advanceTimersByTimeAsync(0);
      for (const { complete } of subscribers) expect(complete).toHaveBeenCalledExactlyOnceWith(null);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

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
