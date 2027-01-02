import { afterEach, expect, it, vi } from "vitest";
import { installLocalSession } from "@/tests/helpers/localSession";
import { makeSession } from "@/tests/helpers/messages";
import { captureMessageCacheContext, invalidateMessageCacheContext } from "./messageCacheLifecycle";
import { clearScheduleMonths, readScheduleMonth, saveScheduleMonth } from "./scheduleMonthCache";

const session = makeSession();
const start = new Date(2026, 9, 1);
const event = {
  family_id: session.family_id, visibility: "family" as const,
  starts_at: new Date(2026, 9, 5, 12).toISOString(), title: "not-for-storage", note: "sensitive",
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("stores only local daily counts for the current family's shared events", () => {
  const local = installLocalSession(session);
  const context = captureMessageCacheContext(session);
  saveScheduleMonth(context, start, [
    event, { ...event, visibility: "private" }, { ...event, family_id: "other" },
    { ...event, starts_at: new Date(2026, 10, 5).toISOString() },
  ]);
  const counts = readScheduleMonth(context, start)!.counts;
  expect(counts[4]).toBe(1);
  expect(counts.reduce((a, b) => a + b)).toBe(1);
  const raw = local.localStorage.setItem.mock.calls.at(-1)![1];
  expect(raw).not.toMatch(/not-for-storage|sensitive|starts_at|member_token|family_code/);
  saveScheduleMonth(context, start, []);
  expect(readScheduleMonth(context, start)!.counts[4]).toBe(0);
  clearScheduleMonths(session);
  expect(readScheduleMonth(context, start)).toBeNull();
});

it("rejects old responses after a change of member or a new session for the same member", () => {
  const local = installLocalSession(session);
  const old = captureMessageCacheContext(session);
  saveScheduleMonth(old, start, [event]);
  const other = makeSession({ member_id: "other" });
  local.setSession(other);
  expect(readScheduleMonth(captureMessageCacheContext(other), start)).toBeNull();
  expect(readScheduleMonth(old, start)).toBeNull();
  local.setSession(session);
  invalidateMessageCacheContext(session);
  const fresh = captureMessageCacheContext(session);
  expect(readScheduleMonth(fresh, start)).toBeNull();
  saveScheduleMonth(fresh, start, [event]);
  saveScheduleMonth(old, start, []);
  expect(readScheduleMonth(fresh, start)!.counts[4]).toBe(1);
});

it("bounds recent months, expires previews and discards incomplete results", () => {
  vi.useFakeTimers();
  installLocalSession(session);
  const context = captureMessageCacheContext(session);
  for (let i = 0; i < 4; i++) saveScheduleMonth(context, new Date(2026, 9 + i, 1), []);
  expect(readScheduleMonth(context, start)).toBeNull();
  saveScheduleMonth(context, start, [event]);
  saveScheduleMonth(context, start, Array(300).fill(event));
  expect(readScheduleMonth(context, start)).toBeNull();
  saveScheduleMonth(context, start, [event]);
  vi.advanceTimersByTime(300_000);
  expect(readScheduleMonth(context, start)).toBeNull();
});

it("falls back to normal server reads on corrupted data or storage failures", () => {
  const local = installLocalSession(session);
  const context = captureMessageCacheContext(session);
  saveScheduleMonth(context, start, [event]);
  const key = local.localStorage.setItem.mock.calls.at(-1)![0];
  local.data.set(key, "{");
  expect(readScheduleMonth(context, start)).toBeNull();
  local.localStorage.setItem.mockImplementation(() => { throw new Error("quota"); });
  expect(() => saveScheduleMonth(context, start, [event])).not.toThrow();
  expect(readScheduleMonth(context, start)).toBeNull();
});
