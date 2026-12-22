"use client";

import { memberLoadMessage, type MemberLoadError } from "@/lib/memberLoadError";

import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { pageOrigin } from "@/lib/pageOrigin";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import PageHeader from "@/components/ui/PageHeader";
import { calendarLabel } from "@/lib/format";
import AppLoading from "@/components/AppLoading";
import { useDialog } from "@/components/Dialog";
import { useLanguage } from "@/components/LanguageProvider";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { useToast } from "@/components/Toast";
import { listAlbumItems, removeAlbumItem } from "@/lib/albumService";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { validateMemberPage } from "@/lib/documentMemberCheck";
import { trackLoadedImage, useCachedImage } from "@/lib/imageCache";
import { listMembers } from "@/lib/memberService";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import type { AlbumItem } from "@/types/album";
import type { FamilyMember } from "@/types/member";

type AlbumViewMode = "timeline" | "calendar";

interface IndexedAlbumEntry {
  item: AlbumItem;
  index: number;
  date: Date;
  year: number;
  monthIndex: number;
  dayOfMonth: number;
  monthKey: string;
  dayKey: string;
}

interface DayGroup {
  dayKey: string;
  dayOfMonth: number;
  date: Date;
  entries: IndexedAlbumEntry[];
}

interface MonthGroup {
  monthKey: string;
  year: number;
  monthIndex: number;
  monthDate: Date;
  serial: number;
  entries: IndexedAlbumEntry[];
  daysMap: Map<number, DayGroup>;
  recordedDaysCount: number;
}

const WEEKDAY_LABELS = {
  zh: ["一", "二", "三", "四", "五", "六", "日"],
  ja: ["月", "火", "水", "木", "金", "土", "日"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
} as const;

function toMonthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

function toDayKey(year: number, monthIndex: number, dayOfMonth: number): string {
  return `${toMonthKey(year, monthIndex)}-${String(dayOfMonth).padStart(2, "0")}`;
}

function parseLocalDate(iso: string): Date {
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) ? parsed : new Date(0);
}

function parseMonthKey(key: string): { year: number; monthIndex: number; serial: number; date: Date } | null {
  const parts = key.split("-");
  if (parts.length !== 2) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const monthIndex = month - 1;
  return {
    year,
    monthIndex,
    serial: year * 12 + monthIndex,
    date: new Date(year, monthIndex, 1),
  };
}

function fromMonthSerial(serial: number): { year: number; monthIndex: number; key: string; date: Date } {
  const year = Math.floor(serial / 12);
  const monthIndex = serial % 12;
  return {
    year,
    monthIndex,
    key: toMonthKey(year, monthIndex),
    date: new Date(year, monthIndex, 1),
  };
}

function newestDayInMonth(group: MonthGroup | undefined): string | null {
  if (!group || group.daysMap.size === 0) return null;
  let maxDay = -1;
  let result: string | null = null;
  group.daysMap.forEach((dayGroup, dayNum) => {
    if (dayNum > maxDay) {
      maxDay = dayNum;
      result = dayGroup.dayKey;
    }
  });
  return result;
}

export default function AlbumPage() {
  return (
    <Suspense fallback={<AppLoading tone="members" message="" />}>
      <AlbumContent />
    </Suspense>
  );
}

function AlbumContent() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  const searchParams = useSearchParams();
  const origin = pageOrigin(searchParams);
  const ownerParam = searchParams.get("member")?.trim() || null;

  const [session, setSession] = useState<LocalSession | null>(null);
  const [owner, setOwner] = useState<FamilyMember | null>(null);
  const [items, setItems] = useState<AlbumItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadIssue, setLoadError] = useState<MemberLoadError | null>(null);
  const loadError = memberLoadMessage(loadIssue, language);
  const [retry, setRetry] = useState(0);
  const removingRef = useRef(false);
  const [removing, setRemoving] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<AlbumViewMode>("timeline");
  const [activeMonthKey, setActiveMonthKey] = useState<string | null>(null);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const handleOpenLightbox = useCallback((index: number) => {
    setLightboxIndex(index);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setLightboxIndex(null);
    setItems([]);
    setOwner(null);
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }
    const local = loadSession();
    if (!local) {
      router.replace("/");
      return () => {
        cancelled = true;
      };
    }

    const context = captureMessageCacheContext(local);
    const isCurrent = () => !cancelled && isMessageContextCurrent(context);
    async function run(localSession: LocalSession) {
      try {
        const fresh = await validateMemberPage("/album", localSession, context);
        if (!isCurrent()) return;
        if (!fresh) {
          clearSession();
          setSession(null);
          setLoadError("chatSessionExpired");
          setLoading(false);
          return;
        }
        saveSession(fresh);
        setSession(fresh);
        const ownerId = ownerParam ?? fresh.member_id;
        const [members, albumItems] = await Promise.all([
          listMembers(fresh, { includeRemoved: true }),
          listAlbumItems(fresh, ownerId),
        ]);
        if (!isCurrent()) return;
        setOwner(members.find((m) => m.id === ownerId) ?? null);
        setItems(albumItems);
        setLoading(false);
      } catch (err) {
        if (!isCurrent()) return;
        setLoadError({ error: err, fallback: "albumLoadFailed" });
        setLoading(false);
      }
    }

    queueMicrotask(() => { if (!cancelled) void run(local); });
    return () => {
      cancelled = true;
    };
  }, [ownerParam, router, retry]);

  const { monthGroups, monthGroupMap, earliestSerial, latestSerial } = useMemo(() => {
    const groups = new Map<string, MonthGroup>();
    items.forEach((item, index) => {
      const date = parseLocalDate(item.created_at);
      const year = date.getFullYear();
      const monthIndex = date.getMonth();
      const dayOfMonth = date.getDate();
      const monthKey = toMonthKey(year, monthIndex);
      const dayKey = toDayKey(year, monthIndex, dayOfMonth);
      const entry: IndexedAlbumEntry = {
        item,
        index,
        date,
        year,
        monthIndex,
        dayOfMonth,
        monthKey,
        dayKey,
      };
      let group = groups.get(monthKey);
      if (!group) {
        group = {
          monthKey,
          year,
          monthIndex,
          monthDate: new Date(year, monthIndex, 1),
          serial: year * 12 + monthIndex,
          entries: [],
          daysMap: new Map<number, DayGroup>(),
          recordedDaysCount: 0,
        };
        groups.set(monthKey, group);
      }
      group.entries.push(entry);
      let dayGroup = group.daysMap.get(dayOfMonth);
      if (!dayGroup) {
        dayGroup = { dayKey, dayOfMonth, date: new Date(year, monthIndex, dayOfMonth), entries: [] };
        group.daysMap.set(dayOfMonth, dayGroup);
      }
      dayGroup.entries.push(entry);
    });

    groups.forEach((group) => {
      group.recordedDaysCount = group.daysMap.size;
    });
    const sorted = Array.from(groups.values()).sort((a, b) => b.serial - a.serial);

    return {
      monthGroups: sorted,
      monthGroupMap: groups,
      earliestSerial: sorted.length > 0 ? sorted[sorted.length - 1].serial : null,
      latestSerial: sorted.length > 0 ? sorted[0].serial : null,
    };
  }, [items]);

  const resolvedMonthInfo = useMemo(() => {
    if (monthGroups.length === 0 || earliestSerial === null || latestSerial === null) {
      return null;
    }
    const parsed = activeMonthKey ? parseMonthKey(activeMonthKey) : null;
    if (parsed && parsed.serial >= earliestSerial && parsed.serial <= latestSerial) {
      return {
        year: parsed.year,
        monthIndex: parsed.monthIndex,
        serial: parsed.serial,
        key: activeMonthKey as string,
        date: parsed.date,
      };
    }
    const fallback = monthGroups[0];
    return {
      year: fallback.year,
      monthIndex: fallback.monthIndex,
      serial: fallback.serial,
      key: fallback.monthKey,
      date: fallback.monthDate,
    };
  }, [activeMonthKey, earliestSerial, latestSerial, monthGroups]);

  const activeMonthGroup = resolvedMonthInfo ? monthGroupMap.get(resolvedMonthInfo.key) : undefined;

  const selectedDayGroup = useMemo(() => {
    if (!activeMonthGroup || activeMonthGroup.daysMap.size === 0) return null;
    if (selectedDayKey) {
      for (const group of activeMonthGroup.daysMap.values()) {
        if (group.dayKey === selectedDayKey) return group;
      }
    }
    const fallbackKey = newestDayInMonth(activeMonthGroup);
    if (!fallbackKey) return null;
    for (const group of activeMonthGroup.daysMap.values()) {
      if (group.dayKey === fallbackKey) return group;
    }
    return null;
  }, [activeMonthGroup, selectedDayKey]);

  const handleOpenMonthCalendar = useCallback((group: MonthGroup) => {
    setActiveMonthKey(group.monthKey);
    setSelectedDayKey(newestDayInMonth(group));
    setViewMode("calendar");
  }, []);

  const handleShiftMonth = useCallback(
    (delta: number) => {
      if (!resolvedMonthInfo || earliestSerial === null || latestSerial === null) return;
      const targetSerial = resolvedMonthInfo.serial + delta;
      if (targetSerial < earliestSerial || targetSerial > latestSerial) return;
      const target = fromMonthSerial(targetSerial);
      setActiveMonthKey(target.key);
      setSelectedDayKey(newestDayInMonth(monthGroupMap.get(target.key)));
    },
    [earliestSerial, latestSerial, monthGroupMap, resolvedMonthInfo],
  );

  const isOwn = !!session && !!owner && owner.id === session.member_id;

  const handleRemove = useCallback(
    async (item: AlbumItem) => {
      if (!session || !isOwn || item.owner_member_id !== session.member_id || removingRef.current) return;
      const context = captureMessageCacheContext(session);
      const ok = await dialog.confirm({
        title: t("albumRemove"),
        danger: true,
        message: t("albumRemoveConfirm"),
      });
      if (!ok || removingRef.current || !isMessageContextCurrent(context)) return;
      removingRef.current = true;
      setRemoving(true);
      try {
        await removeAlbumItem(session, item.id);
        if (!isMessageContextCurrent(context)) return;
        toast.success(t("albumRemoved"));
        const next = items.filter((i) => i.id !== item.id);
        setItems((prev) => prev.filter((i) => i.id !== item.id));
        setLightboxIndex((current) => {
          if (current === null || next.length === 0) return null;
          return Math.min(current, next.length - 1);
        });
      } catch (err) {
        if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
      } finally {
        removingRef.current = false;
        if (isMessageContextCurrent(context)) setRemoving(false);
      }
    },
    [session, isOwn, items, dialog, t, toast, language],
  );

  if (loading) {
    return <AppLoading tone="members" message={t("commonLoading")} />;
  }

  const title = isOwn
    ? t("albumMineTitle")
    : t("albumOfTitle", { nickname: owner?.nickname ?? "" });

  const weekdayLabels = WEEKDAY_LABELS[language] ?? WEEKDAY_LABELS.zh;
  const leadingBlanks = resolvedMonthInfo
    ? (new Date(resolvedMonthInfo.year, resolvedMonthInfo.monthIndex, 1).getDay() + 6) % 7
    : 0;
  const daysInMonth = resolvedMonthInfo
    ? new Date(resolvedMonthInfo.year, resolvedMonthInfo.monthIndex + 1, 0).getDate()
    : 0;
  const canPrevMonth =
    resolvedMonthInfo !== null && earliestSerial !== null && resolvedMonthInfo.serial > earliestSerial;
  const canNextMonth =
    resolvedMonthInfo !== null && latestSerial !== null && resolvedMonthInfo.serial < latestSerial;

  return (
    <div className="app-page">
      <PageHeader
        title={title}
        backHref={origin.href}
        backLabel={t(origin.label)}
        avatar={owner && (
          <MemberAvatarCircle
            session={session}
            avatarRef={owner.avatar_url ?? null}
            name={owner.nickname}
            className="h-10 w-10 shrink-0 rounded-full bg-white text-base font-semibold text-slate-700 shadow-sm ring-1 ring-white/80"
            ariaHidden
          />
        )}
        action={items.length > 0 && (
          <span className="shrink-0 whitespace-nowrap text-sm tabular-nums text-slate-600">
            {t("albumSize", { count: items.length })}
          </span>
        )}
      />

      {loadError ? (
        <div className="section-card text-center">
          <p role="alert" className="text-sm leading-relaxed text-slate-600">{loadError}</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => setRetry((n) => n + 1)}>{t("chatRetry")}</button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-8">
          <section className="flex w-full max-w-md flex-col items-center rounded-2xl bg-white px-6 py-10 text-center ring-1 ring-slate-200/70">
            <div
              className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"
              aria-hidden="true"
            >
              <svg
                className="h-8 w-8"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 32 32"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="4.5" y="7.5" width="20" height="17" rx="3.5" />
                <path d="M5 20.5l4.8-4.5a1.5 1.5 0 0 1 2.1.1l3.6 3.7" />
                <circle cx="10.5" cy="12.5" r="1.4" />
                <path d="M22.5 14.5c3.5-.4 5.5-2.6 5.5-6-3.4 0-5.6 2-5.5 6Z" fill="#eaf5d5" />
                <path d="M22.5 14.5v4.5" />
              </svg>
            </div>
            <h2 className="text-base font-bold text-ink">{t("albumEmptyTitle")}</h2>
            <p className="mt-2 max-w-[260px] text-sm leading-relaxed text-slate-600">
              {isOwn ? t("albumEmptyOwn") : t("albumEmptyOther")}
            </p>
            <Link href="/chat" className="btn-primary mx-auto mt-6 w-full max-w-[220px]">
              {t("previewBackChat")}
            </Link>
          </section>
        </div>
      ) : (
        <div data-album-grid className="flex flex-col gap-5">
          {/* Two-mode switcher: Timeline vs Calendar */}
          <div
            role="group"
            aria-label={t("albumViewSwitchAria")}
            className="grid min-h-11 grid-cols-2 gap-1 rounded-2xl bg-[#efede6] p-1"
          >
            <button
              type="button"
              aria-pressed={viewMode === "timeline"}
              onClick={() => setViewMode("timeline")}
              className={`min-h-10 rounded-xl px-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                viewMode === "timeline"
                  ? "bg-brand-100 font-semibold text-brand-950 shadow-[0_1px_2px_rgba(41,48,41,0.06)] ring-1 ring-inset ring-brand-500/35"
                  : "font-medium text-slate-600 hover:text-ink"
              }`}
            >
              {t("albumViewTimeline")}
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "calendar"}
              onClick={() => setViewMode("calendar")}
              className={`min-h-10 rounded-xl px-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                viewMode === "calendar"
                  ? "bg-brand-100 font-semibold text-brand-950 shadow-[0_1px_2px_rgba(41,48,41,0.06)] ring-1 ring-inset ring-brand-500/35"
                  : "font-medium text-slate-600 hover:text-ink"
              }`}
            >
              {t("albumViewCalendar")}
            </button>
          </div>

          {viewMode === "timeline" ? (
            <div className="flex flex-col gap-6">
              {monthGroups.map((group) => {
                const monthTitle = calendarLabel(group.monthDate, language, "monthLong");
                return (
                  <section
                    key={group.monthKey}
                    aria-labelledby={`album-month-${group.monthKey}`}
                    className="flex flex-col gap-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                      <h2
                        id={`album-month-${group.monthKey}`}
                        className="text-[15px] font-bold text-ink"
                      >
                        {monthTitle}
                      </h2>
                      <button
                        type="button"
                        onClick={() => handleOpenMonthCalendar(group)}
                        aria-label={t("albumMonthOpenCalendarAria", { month: monthTitle })}
                        className="inline-flex min-h-11 items-center gap-0.5 rounded-lg px-2 text-xs font-medium tabular-nums text-slate-600 transition hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                      >
                        <span>
                          {t("albumMonthStats", {
                            days: group.recordedDaysCount,
                            count: group.entries.length,
                          })}
                        </span>
                        <ChevronRightIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {group.entries.map((entry) => (
                        <AlbumThumb
                          key={entry.item.id}
                          session={session}
                          item={entry.item}
                          index={entry.index}
                          onOpenIndex={handleOpenLightbox}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : resolvedMonthInfo ? (
            <div className="flex flex-col gap-4">
              {/* Calendar Life month switcher & summary */}
              <section aria-label={calendarLabel(resolvedMonthInfo.date, language, "monthLong")} className="flex flex-col gap-3">
                <div className="flex flex-col items-center gap-0.5">
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={!canPrevMonth}
                      onClick={() => handleShiftMonth(-1)}
                      aria-label={t("albumPrevMonth")}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 transition hover:bg-[#efede6] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
                    >
                      <ChevronLeftIcon className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <h2 className="min-w-[8rem] text-center text-base font-bold tabular-nums text-ink">
                      {calendarLabel(resolvedMonthInfo.date, language, "monthLong")}
                    </h2>
                    <button
                      type="button"
                      disabled={!canNextMonth}
                      onClick={() => handleShiftMonth(1)}
                      aria-label={t("albumNextMonth")}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 transition hover:bg-[#efede6] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
                    >
                      <ChevronRightIcon className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-xs tabular-nums text-slate-500">
                    {activeMonthGroup
                      ? t("albumCalendarSummary", {
                          days: activeMonthGroup.recordedDaysCount,
                          count: activeMonthGroup.entries.length,
                        })
                      : t("albumCalendarMonthEmpty")}
                  </p>
                </div>

                {/* Weekday row */}
                <div className="grid grid-cols-7 gap-1 px-0.5 text-center sm:gap-1.5" aria-hidden="true">
                  {weekdayLabels.map((label) => (
                    <div key={label} className="py-1 text-xs font-medium text-slate-500">
                      {label}
                    </div>
                  ))}
                </div>

                {/* Photo calendar grid */}
                <div className="grid grid-cols-7 gap-1 px-0.5 py-0.5 sm:gap-1.5">
                  {Array.from({ length: leadingBlanks }).map((_, i) => (
                    <div key={`blank-${i}`} className="aspect-[4/5]" aria-hidden="true" />
                  ))}
                  {Array.from({ length: daysInMonth }).map((_, idx) => {
                    const dayNum = idx + 1;
                    const dayGroup = activeMonthGroup?.daysMap.get(dayNum);
                    if (!dayGroup) {
                      return (
                        <div
                          key={dayNum}
                          className="flex aspect-[4/5] min-h-11 items-center justify-center rounded-xl bg-[#f1efe8] text-xs font-medium tabular-nums text-slate-500"
                        >
                          {dayNum}
                        </div>
                      );
                    }
                    const selected = selectedDayGroup?.dayKey === dayGroup.dayKey;
                    return (
                      <CalendarDayPhotoCell
                        key={dayGroup.dayKey}
                        session={session}
                        dayGroup={dayGroup}
                        selected={selected}
                        onSelectDay={setSelectedDayKey}
                      />
                    );
                  })}
                </div>
              </section>

              {/* Selected day linked photo card */}
              {selectedDayGroup ? (
                <section
                  aria-labelledby="album-selected-day-title"
                  className="flex flex-col gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-slate-200/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-brand-500 ring-2 ring-brand-100"
                        aria-hidden="true"
                      />
                      <h3 id="album-selected-day-title" className="truncate text-[15px] font-bold text-ink">
                        {calendarLabel(selectedDayGroup.date, language, "dayShort")} ·{" "}
                        {calendarLabel(selectedDayGroup.date, language, "weekdayLong")}
                      </h3>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-slate-500">
                      {t("albumDayCount", { count: selectedDayGroup.entries.length })}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {selectedDayGroup.entries.map((entry) => (
                      <AlbumThumb
                        key={entry.item.id}
                        session={session}
                        item={entry.item}
                        index={entry.index}
                        onOpenIndex={handleOpenLightbox}
                      />
                    ))}
                  </div>
                </section>
              ) : (
                <div className="rounded-2xl bg-white px-4 py-6 text-center text-sm text-slate-500 ring-1 ring-slate-200/70">
                  {t("albumCalendarMonthEmpty")}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {lightboxIndex !== null && items[lightboxIndex] ? (
        <AlbumLightbox
          session={session}
          items={items}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          canRemove={isOwn}
          removing={removing}
          onClose={() => setLightboxIndex(null)}
          onRemove={() => handleRemove(items[lightboxIndex])}
          removeLabel={t("albumRemove")}
          closeLabel={t("albumBack")}
        />
      ) : null}
    </div>
  );
}

type AlbumTilePool = {
  callbacks: Map<Element, (visible: boolean) => void>;
  observer: IntersectionObserver | null;
};

const albumTilePools = new Map<Element | null, AlbumTilePool>();

function observeAlbumTile(element: Element, onVisible: (visible: boolean) => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    onVisible(true);
    return () => undefined;
  }
  const container = element.closest("[data-album-grid]");
  let pool = albumTilePools.get(container);
  if (!pool) {
    const callbacks = new Map<Element, (visible: boolean) => void>();
    pool = {
      callbacks,
      observer: new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            callbacks.get(entry.target)?.(entry.isIntersecting);
          }
        },
        { rootMargin: "180px 0px" },
      ),
    };
    albumTilePools.set(container, pool);
  }
  const activePool = pool;
  activePool.callbacks.set(element, onVisible);
  activePool.observer?.observe(element);
  return () => {
    if (activePool.callbacks.get(element) !== onVisible) return;
    activePool.callbacks.delete(element);
    activePool.observer?.unobserve(element);
    if (activePool.callbacks.size === 0) {
      // Switching views removes the last old tile before mounting the new
      // ones in the same React commit. Only retire an actually empty grid.
      queueMicrotask(() => {
        if (activePool.callbacks.size || albumTilePools.get(container) !== activePool) return;
        activePool.observer?.disconnect();
        albumTilePools.delete(container);
      });
    }
  };
}

function useAlbumTileVisible() {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observeAlbumTile(el, setVisible);
  }, []);
  return { ref, visible };
}

const CalendarDayPhotoCell = memo(function CalendarDayPhotoCell({
  session,
  dayGroup,
  selected,
  onSelectDay,
}: {
  session: LocalSession | null;
  dayGroup: DayGroup;
  selected: boolean;
  onSelectDay: (dayKey: string) => void;
}) {
  const { language, t } = useLanguage();
  const [broken, setBroken] = useState(false);
  const { ref, visible } = useAlbumTileVisible();
  const cover = dayGroup.entries[0]?.item;
  const media = useCachedImage(session, cover?.image_ref ?? null, { enabled: visible, thumbnail: true });
  const hasImage = Boolean(media.url) && !broken && media.status !== "error";

  return (
    <button
      ref={ref}
      type="button"
      data-album-tile={"cover-" + dayGroup.dayKey}
      onClick={() => onSelectDay(dayGroup.dayKey)}
      aria-pressed={selected}
      aria-label={t("albumCalendarDayAria", {
        date: calendarLabel(dayGroup.date, language, "fullDate"),
        count: dayGroup.entries.length,
      })}
      className={`group relative aspect-[4/5] min-h-11 transition duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 ${
        selected
          ? "z-10 -translate-y-0.5 rounded-[14px] bg-[#fffdf9] p-[2.5px] shadow-[0_6px_14px_rgba(41,61,29,0.16)] ring-[1.5px] ring-brand-700/80 motion-reduce:translate-y-0"
          : "rounded-xl p-0 hover:brightness-95"
      }`}
    >
      <span
        className={`relative block h-full w-full overflow-hidden ${
          selected ? "rounded-[10.5px]" : "rounded-xl ring-1 ring-inset ring-black/[0.06]"
        } ${hasImage ? "bg-slate-200/70" : "bg-brand-100"}`}
      >
        {hasImage ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={media.url ?? undefined}
              loading="lazy"
              decoding="async" onLoad={trackLoadedImage} sizes="(min-width: 640px) 7rem, 14vw"
              onError={() => setBroken(true)}
              alt=""
              draggable={false}
              className="h-full w-full object-cover"
            />
            <span
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-black/20 to-transparent"
              aria-hidden="true"
            />
          </>
        ) : null}
        <span
          className={`absolute left-1.5 top-1 text-xs font-semibold tabular-nums leading-4 ${
            hasImage ? "text-white" : "text-brand-950"
          }`}
        >
          {dayGroup.dayOfMonth}
        </span>
        {dayGroup.entries.length > 1 ? (
          <span
            className={`absolute bottom-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
              hasImage ? "bg-white shadow-sm" : "bg-brand-700"
            }`}
            aria-hidden="true"
          />
        ) : null}
      </span>
    </button>
  );
});

const AlbumThumb = memo(function AlbumThumb({
  session,
  item,
  index,
  onOpenIndex,
}: {
  session: LocalSession | null;
  item: AlbumItem;
  index: number;
  onOpenIndex: (index: number) => void;
}) {
  const { t, language } = useLanguage();
  const [broken, setBroken] = useState(false);
  const { ref, visible } = useAlbumTileVisible();
  const media = useCachedImage(session, item.image_ref, { enabled: visible, thumbnail: true });
  const number = index + 1;
  return (
    <button
      ref={ref}
      type="button"
      data-album-tile={number}
      onClick={() => onOpenIndex(index)}
      aria-label={t("albumPhoto", { number, date: calendarLabel(item.created_at, language, "fullDate") })}
      className="group relative aspect-square overflow-hidden rounded-xl bg-slate-200/70 ring-1 ring-inset ring-black/5 transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
    >
      {broken || media.status === "error" ? (
        <span className="text-sm font-semibold text-slate-700">{t("chatRetryLoad")}</span>
      ) : media.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={media.url}
          sizes="(min-width: 640px) 11rem, 33vw" loading="lazy" decoding="async" onLoad={trackLoadedImage} onError={() => setBroken(true)}
          alt=""
          className="h-full w-full object-cover transition group-hover:brightness-95"
          draggable={false}
        />
      ) : (
        <span
          aria-hidden="true" className="block h-full w-full bg-stone-100"
        />
      )}
    </button>
  );
});

function AlbumLightbox({
  session,
  items,
  index,
  onIndexChange,
  canRemove,
  removing,
  onClose,
  onRemove,
  removeLabel,
  closeLabel,
}: {
  session: LocalSession | null;
  items: AlbumItem[];
  index: number;
  onIndexChange: (index: number) => void;
  canRemove: boolean;
  removing: boolean;
  onClose: () => void;
  onRemove: () => void;
  removeLabel: string;
  closeLabel: string;
}) {
  const item = items[index];
  const { language, t } = useLanguage();
  const panel = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const album = panel.current?.closest(".app-page") ?? panel.current?.parentElement;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
      else if (album?.isConnected) album.querySelector<HTMLElement>("[data-page-back]")?.focus();
    };
  }, []);
  // Removing a photo or reaching the last arrow can detach the focused button.
  // Never take focus away from a pending confirmation dialog.
  useEffect(() => {
    if (document.activeElement === document.body) closeButton.current?.focus({ preventScroll: true });
  }, [item.id, removing]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;
  const goPrev = useCallback(() => {
    if (index > 0) onIndexChange(index - 1);
  }, [index, onIndexChange]);
  const goNext = useCallback(() => {
    if (index < items.length - 1) onIndexChange(index + 1);
  }, [index, items.length, onIndexChange]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !panel.current?.contains(document.activeElement)) return;
      if (e.key === "Tab") {
        const buttons = Array.from(panel.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "ArrowRight") goNext();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, goPrev, goNext]);

  function handleTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1) { touchStartRef.current = null; return; }
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }
  function handleTouchEnd(e: React.TouchEvent) {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.touches.length || !e.changedTouches.length) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // Horizontal swipe only, with a comfortable threshold.
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
    if (e.cancelable) e.preventDefault();
    if (dx > 0) goPrev();
    else goNext();
  }

  const arrowClass =
    "absolute top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-zinc-900/80 text-white transition hover:bg-zinc-800 active:bg-zinc-700 disabled:opacity-0";

  return (
    <div
      ref={panel}
      aria-label={t("albumPhoto", { number: index + 1, date: calendarLabel(item.created_at, language, "fullDate") })}
      className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-[#0b0c0b]/95"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-[max(env(safe-area-inset-top),0.875rem)]">
        <button
          ref={closeButton}
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="tool-icon-button border border-white/15 !bg-white/15 !text-white hover:!bg-white/25 active:!bg-white/30"
        >
          <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
        </button>
        <span className="truncate text-sm font-medium tabular-nums text-white/90" role="status">
          {calendarLabel(item.created_at, language, "dayShort")} · {index + 1} / {items.length}
        </span>
        {canRemove ? (
          <button
            type="button"
            disabled={removing}
            onClick={onRemove}
            className="min-h-11 shrink-0 whitespace-nowrap rounded-full border border-white/10 bg-white/10 px-3.5 py-2 text-xs font-medium text-rose-200 transition hover:bg-white/20 active:bg-white/25"
          >
            {removing ? t("commonLoading") : removeLabel}
          </button>
        ) : (
          <span className="h-11 w-11 shrink-0" aria-hidden="true" />
        )}
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        onTouchCancel={() => { touchStartRef.current = null; }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <AlbumPhoto key={item.id + "-" + attempt} session={session} item={item}
          onClose={onClose} closeLabel={closeLabel} retry={() => {
            closeButton.current?.focus({ preventScroll: true });
            setAttempt((n) => n + 1);
          }} />

        {hasPrev ? (
          <button
            type="button"
            onClick={goPrev}
            className={`${arrowClass} left-3`}
            aria-label={t("albumPrevious")}
          >
            <ChevronLeftIcon className="h-6 w-6" aria-hidden="true" />
          </button>
        ) : null}
        {hasNext ? (
          <button
            type="button"
            onClick={goNext}
            className={`${arrowClass} right-3`}
            aria-label={t("albumNext")}
          >
            <ChevronRightIcon className="h-6 w-6" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="px-4 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-2 text-center">
        <p className="text-xs text-white/60">{t("albumLightboxHint")}</p>
      </div>
    </div>
  );
}

function AlbumPhoto({ session, item, closeLabel, onClose, retry }: {
  session: LocalSession | null;
  item: AlbumItem;
  closeLabel: string;
  onClose: () => void;
  retry: () => void;
}) {
  const { t } = useLanguage();
  const [broken, setBroken] = useState(false);
  const media = useCachedImage(session, item.image_ref, { preview: true });
  if (broken || media.status === "error") {
    return (
      <div className="px-16 text-center">
        <p className="mb-3 text-sm text-white" role="alert">{t("mediaLoadFailed")}</p>
        <button type="button" className="btn-primary" onClick={retry}>{t("chatRetryLoad")}</button>
      </div>
    );
  }
  return (
    <button type="button" onClick={onClose} aria-label={closeLabel}
      className="flex h-full w-full items-center justify-center p-4">
      {media.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media.url} alt="" decoding="async" onLoad={trackLoadedImage} sizes="100vw" onError={() => setBroken(true)} draggable={false}
          className="max-h-full max-w-full object-contain" />
      ) : <span className="text-sm text-white/90" role="status">{t("commonLoading")}</span>}
    </button>
  );
}
