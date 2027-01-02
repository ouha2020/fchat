import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { calendarLabel } from "@/lib/format";
import { createLatestRequestGate } from "@/lib/latestRequest";
import type { LocalSession } from "@/lib/authLocal";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { getPersonalDashboard } from "@/lib/personalDashboardService";
import { addDays, itemTypeLabel, LockBadge, recurrenceLabel } from "./schedulePresentation";
import type { PersonalDashboard, PersonalDashboardScheduleItem } from "@/types/personalDashboard";

// The groups are relative to today. Paging through months does not change them,
// and a slow or failed summary must never block the calendar.
export function usePersonalSchedule(session: LocalSession | null, enabled: boolean) {
  const [dashboard, setDashboard] = useState<PersonalDashboard | null>(null);
  const [failed, setFailed] = useState(false);
  const requests = useRef(createLatestRequestGate());
  const pending = useRef(false);

  const refresh = useCallback(async (background = false) => {
    if (!session || !enabled || (background && pending.current)) return;
    const isLatest = requests.current.begin();
    const context = captureMessageCacheContext(session);
    const current = () => isLatest() && isMessageContextCurrent(context);
    pending.current = true;
    if (!background) setFailed(false);
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    try {
      const result = await getPersonalDashboard(session, start, addDays(start, 1), now);
      if (!current()) return;
      setDashboard(result);
      setFailed(false);
      return true;
    } catch {
      if (!current()) return;
      setFailed(true);
      return false;
    } finally {
      if (isLatest()) pending.current = false;
    }
  }, [enabled, session]);

  useEffect(() => {
    const gate = requests.current;
    setDashboard(null);
    setFailed(false);
    void refresh();
    return () => {
      gate.invalidate();
      pending.current = false;
    };
  }, [refresh]);

  return { dashboard, failed, refresh };
}

export default function PersonalSchedule({
  dashboard,
  today,
  failed,
  onRetry,
  onOpen,
}: {
  dashboard: PersonalDashboard | null;
  today: PersonalDashboardScheduleItem[];
  failed: boolean;
  onRetry: () => void;
  onOpen: (itemId: string) => void;
}) {
  const { language, t } = useLanguage();
  if (failed) {
    return (
      <div role="alert" className="error-note flex flex-wrap items-center justify-between gap-2">
        {t("scheduleRangeError")}
        <button type="button" className="btn-secondary" onClick={onRetry}>{t("chatRetry")}</button>
      </div>
    );
  }
  if (!dashboard) return <div role="status" className="status-note">{t("commonLoading")}</div>;

  // Use the full list for today. The summary RPC caps this group at five.
  const groups = [
    { items: today, title: t("meTodayAssigned"), empty: t("meTodayAssignedEmpty"), tone: "brand" },
    { items: dashboard.upcoming, title: t("meUpcoming"), empty: t("meUpcomingEmpty"), tone: "amber" },
    { items: dashboard.created_by_me, title: t("meCreatedByMe"), empty: t("meCreatedByMeEmpty"), tone: "sky" },
    { items: dashboard.recent_done, title: t("meRecentDone"), empty: t("meRecentDoneEmpty"), tone: "slate", done: true },
  ] as const;

  return (
    <div className="personal-schedule surface-group divide-y divide-stone-100 px-4">
      {groups.map((group) => (
        <DashboardSection key={group.tone} {...group} language={language} t={t} onOpen={onOpen} />
      ))}
    </div>
  );
}

function DashboardSection({
  title,
  empty,
  items,
  language,
  t,
  onOpen,
  tone,
  done = false,
}: {
  title: string;
  empty: string;
  items: PersonalDashboardScheduleItem[];
  language: string;
  t: ReturnType<typeof useLanguage>["t"];
  onOpen: (itemId: string) => void;
  tone: DashboardTone;
  done?: boolean;
}) {
  const sectionTone = dashboardTone(tone);
  const [expanded, setExpanded] = useState(false);
  const limit = 3;

  return (
    <section className="min-w-0 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${sectionTone.dot}`}
          aria-hidden="true"
        />
        <h2 className="min-w-0 break-words text-base font-bold text-slate-900">
          {title}
        </h2>
        {items.length > 0 && (
          <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-stone-100 px-1.5 text-xs font-semibold text-slate-600">
            {items.length}
          </span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="mt-1 break-words pl-[18px] text-sm leading-5 text-slate-600">{empty}</p>
      ) : (
        <div className="mt-1 flex flex-col divide-y divide-stone-100">
          {(expanded ? items : items.slice(0, limit)).map((item) => (
            <button
              key={item.id}
              data-personal-event={item.id}
              type="button"
              className="group w-full min-w-0 rounded-xl py-2 text-left transition hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              onClick={() => onOpen(item.id)}
            >
              <div className="personal-event flex min-w-0 items-start gap-3">
                <div
                  className={`personal-event-date w-16 min-w-max shrink-0 rounded-xl px-1 py-2 text-center tabular-nums ${
                    done ? "bg-slate-100" : sectionTone.date
                  }`}
                >
                  <div
                    className={`whitespace-nowrap text-sm font-bold ${
                      done ? "text-slate-500" : sectionTone.time
                    }`}
                  >
                    {calendarLabel(item.starts_at, language, "time")}
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-slate-600">
                    {calendarLabel(item.starts_at, language, "shortDate")}
                  </div>
                </div>
                <div className="min-w-0 flex-1 py-0.5">
                  <div className="flex min-w-0 items-start gap-1.5">
                    <span
                      className={`min-w-0 flex-1 text-base font-semibold leading-5 [overflow-wrap:anywhere] ${
                        done ? "line-through text-slate-500" : "text-slate-900"
                      }`}
                    >
                      {item.title}
                    </span>
                    {item.visibility === "private" ? (
                      <span className="shrink-0">
                        <span className="sr-only">{t("scheduleVisibilityPrivate")}</span>
                        <LockBadge />
                      </span>
                    ) : null}
                    <ChevronRightIcon
                      className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={`tone-chip min-w-0 whitespace-normal break-words ${itemTypeTone(
                        item.item_type,
                      )}`}
                    >
                      {itemTypeLabel(item.item_type, t)}
                    </span>
                    <span className="meta-chip min-w-0 whitespace-normal break-words">
                      {t("scheduleAssignee")} · {item.assignee_nickname}
                    </span>
                    {item.assignee_response === "pending" && !done && (
                      <span className="tone-chip tone-chip-warning">{t("scheduleResponsePending")}</span>
                    )}
                    {item.recurrence_rule && item.recurrence_rule !== "none" ? (
                      <span className="meta-chip min-w-0 whitespace-normal break-words">
                        {recurrenceLabel(item.recurrence_rule, t)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </button>
          ))}
          {items.length > limit && (
            <button type="button" className="btn-ghost w-full" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? t("commonShowLess") : t("meExpandGroup", { count: items.length - limit })}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

type DashboardTone = "brand" | "amber" | "sky" | "slate";

function dashboardTone(tone: DashboardTone): {
  dot: string;
  date: string;
  time: string;
} {
  if (tone === "amber") {
    return {
      dot: "bg-amber-400",
      date: "bg-amber-50",
      time: "text-amber-700",
    };
  }
  if (tone === "sky") {
    return {
      dot: "bg-sky-400",
      date: "bg-sky-50",
      time: "text-sky-700",
    };
  }
  if (tone === "slate") {
    return {
      dot: "bg-slate-400",
      date: "bg-slate-100",
      time: "text-slate-600",
    };
  }
  return {
    dot: "bg-brand-500",
    date: "bg-brand-50",
    time: "text-brand-700",
  };
}

function itemTypeTone(type: string): string {
  if (type === "todo") return "tone-chip-private";
  if (type === "reminder") return "tone-chip-warning";
  return "tone-chip-success";
}
