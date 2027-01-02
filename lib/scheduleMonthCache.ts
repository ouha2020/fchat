import { isMessageContextCurrent, type MessageCacheContext } from "./messageCacheLifecycle";
import type { ScheduleItem } from "@/types/schedule";

// Only aggregated counts for the month grid. Never hydrate real items or details from storage.
const MAX_AGE = 5 * 60_000;
const MAX_MONTHS = 3;
type Owner = Pick<MessageCacheContext["identity"], "family_id" | "member_id">;
export type MonthPreview = { start: number; saved: number; counts: number[] };

function key(owner: Owner) {
  return `family-chat:schedule-months:v1:${owner.family_id}:${owner.member_id}`;
}

export function clearScheduleMonths(owner: Owner) {
  try { window.localStorage.removeItem(key(owner)); } catch { /* Storage is optional. */ }
}

function recentMonths(context: MessageCacheContext): MonthPreview[] {
  if (!context.version || !isMessageContextCurrent(context)) return [];
  try {
    const raw = window.localStorage.getItem(key(context.identity));
    if (!raw) return [];
    const data = JSON.parse(raw);
    if (data.version !== context.version || !Array.isArray(data.months)) return [];
    const now = Date.now();
    return data.months.slice(0, MAX_MONTHS).filter((m: MonthPreview) =>
      m && Number.isSafeInteger(m.start) && Number.isSafeInteger(m.saved) &&
      m.saved <= now && now - m.saved < MAX_AGE &&
      Array.isArray(m.counts) && m.counts.length === 31 &&
      m.counts.every(n => Number.isInteger(n) && n >= 0 && n < 300)
    ).map(({ start, saved, counts }: MonthPreview) => ({ start, saved, counts }));
  } catch { return []; }
}

export function readScheduleMonth(context: MessageCacheContext, start: Date) {
  return recentMonths(context).find(month => month.start === start.getTime()) ?? null;
}

export function saveScheduleMonth(
  context: MessageCacheContext, start: Date,
  rows: readonly Pick<ScheduleItem, "family_id" | "visibility" | "starts_at">[],
) {
  if (!context.version || !isMessageContextCurrent(context)) return;
  const months = recentMonths(context).filter(month => month.start !== start.getTime());
  // A capped response cannot supply reliable daily counts.
  if (rows.length < 300) {
    const counts = Array<number>(31).fill(0);
    for (const row of rows) {
      if (row.family_id !== context.identity.family_id || row.visibility !== "family") continue;
      const day = new Date(row.starts_at);
      if (day.getFullYear() === start.getFullYear() && day.getMonth() === start.getMonth()) {
        counts[day.getDate() - 1]++;
      }
    }
    months.unshift({ start: start.getTime(), saved: Date.now(), counts });
  }
  try {
    window.localStorage.setItem(key(context.identity), JSON.stringify({
      version: context.version, months: months.slice(0, MAX_MONTHS),
    }));
  } catch { /* A quota error must not turn a successful server read into a failure. */ }
}
