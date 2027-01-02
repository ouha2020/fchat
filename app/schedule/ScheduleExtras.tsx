"use client";

import { useState, type Ref } from "react";
import { ChevronRightIcon, MagnifyingGlassIcon, PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { CalendarDaysIcon } from "@/components/ui/FamilyIcons";
import type { useLanguage } from "@/components/LanguageProvider";
import type { LocalSession } from "@/lib/authLocal";
import type { FamilyMember } from "@/types/member";
import type { ScheduleItem } from "@/types/schedule";
import { calendarLabel } from "@/lib/format";
import { localizedJapanHoliday } from "@/lib/localizedJapanHoliday";
import { canManageScheduleItem, canSetScheduleItemStatus } from "@/lib/scheduleAssignmentPolicy";
import {
  assigneeResponseLabel, formatTime, formatDate, itemTypeLabel, LockBadge, recurrenceLabel,
  responseBadgeClass, toDateKey, HolidayChip, scheduleToneClasses,
  type ScheduleAssigneeFilter, type ScheduleTypeFilter, type ScheduleVisibilityFilter,
} from "./schedulePresentation";

const TYPE_FILTERS: ScheduleTypeFilter[] = [
  "all",
  "schedule",
  "todo",
  "reminder",
];

const VISIBILITY_FILTERS: ScheduleVisibilityFilter[] = [
  "all",
  "family",
  "private",
];

function ScheduleCard({
  item,
  session,
  busy,
  t,
  language,
  onOpen,
  onToggle,
  onDelete,
}: {
  item: ScheduleItem;
  session: LocalSession;
  busy: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const canToggle = canSetScheduleItemStatus(item, session);
  const canDelete = canManageScheduleItem(item, session);
  const done = item.status === "done";
  const hasReminder = Boolean(item.remind_at);
  const tone = scheduleToneClasses(item);

  return (
    <article
      className={`relative overflow-hidden rounded-[18px] bg-white px-3 pb-1 pl-4 pt-3 ring-1 transition ${tone.cardRing}`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-1 ${tone.accent}`}
      />
      <div className="flex items-start gap-3">
        <div className="min-w-12 max-w-[29%] shrink-0 text-center tabular-nums">
          <div className={`text-base font-bold leading-5 ${tone.time}`}>
            {formatTime(item.starts_at, language)}
          </div>
          <div className="mt-0.5 text-xs text-slate-600">
            {formatDate(item.starts_at, language)}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start gap-2">
            <h2
              className={`min-w-0 flex-1 break-words text-base font-semibold leading-5 ${
                done ? "line-through text-slate-500" : "text-slate-900"
              }`}
            >
              <button
                type="button"
                className="text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-600"
                onClick={onOpen}
              >
                {item.title}
              </button>
            </h2>
            {item.visibility === "private" ? <LockBadge /> : null}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className={`rounded-full px-2 py-1 font-semibold ring-1 ${tone.badge}`}>
              {itemTypeLabel(item.item_type, t)}
            </span>
            <span className={item.visibility === "private" ? "font-semibold text-violet-800" : ""}>
              {item.visibility === "family"
                ? t("scheduleVisibilityFamily")
                : t("scheduleVisibilityPrivate")}
            </span>
            <span aria-hidden="true">·</span>
            <span className="max-w-full font-medium [overflow-wrap:anywhere]">
              {t("scheduleAssignee")}: {item.assignee_nickname}
            </span>
            {item.assignee_response !== "accepted" ? (
              <span className={responseBadgeClass(item.assignee_response)}>
                {assigneeResponseLabel(item.assignee_response, t)}
              </span>
            ) : null}
            {item.recurrence_rule && item.recurrence_rule !== "none" ? (
              <>
                <span className="hidden">·</span>
                <span className="rounded-full bg-brand-50 px-2 py-1 font-medium text-brand-700 ring-1 ring-brand-100">
                  {recurrenceLabel(item.recurrence_rule, t)}
                </span>
              </>
            ) : null}
          </div>
          {item.ends_at ? (
            <p className="mt-1 break-words text-xs font-medium text-slate-600">
              {t("scheduleEndTime")} · {toDateKey(new Date(item.starts_at)) === toDateKey(new Date(item.ends_at))
                ? "" : formatDate(item.ends_at, language) + " "}{formatTime(item.ends_at, language)}
            </p>
          ) : null}
          {hasReminder && item.remind_at ? (
            <div className="mt-2 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-100">
              <span>
                {t("scheduleReminderTime")}:{" "}
                {toDateKey(new Date(item.remind_at)) !== toDateKey(new Date(item.starts_at))
                  ? formatDate(item.remind_at, language) + " " : ""}
                {formatTime(item.remind_at, language)}
              </span>
              <span className="h-1 w-1 rounded-full bg-amber-300" />
              <span>
                {item.reminded_at
                  ? t("scheduleReminderSent")
                  : t("scheduleReminderPending")}
              </span>
            </div>
          ) : null}
          {item.note ? (
            <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap text-sm leading-5 text-slate-600 [overflow-wrap:anywhere]">
              {item.note}
            </p>
          ) : null}
        </div>
      </div>

      <div className="relative mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-stone-100 pt-1 empty:hidden">
        {canToggle ? (
          <button
            type="button"
            className="btn-ghost !justify-start !px-1 !text-brand-700"
            disabled={busy}
            onClick={onToggle}
          >
            <span aria-hidden="true" className={`h-4 w-4 rounded-full border-2 border-brand-600 ${done ? "bg-brand-500" : ""}`} />
            {done ? t("scheduleRestore") : t("scheduleDone")}
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className={`btn-ghost min-w-0 px-2 text-sm !text-rose-700 hover:bg-rose-50 ${
              canToggle ? "" : "col-span-2 justify-self-end"
            }`}
            disabled={busy}
            onClick={onDelete}
          >
            {t("scheduleDelete")}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function ScheduleFilters({
  inputRef,
  onClose,
  searchText,
  assigneeFilter,
  assigneeUnavailable,
  typeFilter,
  visibilityFilter,
  members,
  hasActiveFilters,
  currentMemberId,
  matchCount,
  openOnly,
  onToggleOpenOnly,
  open,
  t,
  onSearchTextChange,
  onAssigneeFilterChange,
  onTypeFilterChange,
  onVisibilityFilterChange,
  onToggleOpen,
  onClear,
}: {
  inputRef: Ref<HTMLInputElement>;
  onClose: () => void;
  searchText: string;
  assigneeFilter: ScheduleAssigneeFilter;
  assigneeUnavailable: boolean;
  typeFilter: ScheduleTypeFilter;
  visibilityFilter: ScheduleVisibilityFilter;
  members: FamilyMember[];
  hasActiveFilters: boolean;
  currentMemberId: string;
  matchCount: number | null;
  openOnly: boolean;
  onToggleOpenOnly: () => void;
  open: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  onSearchTextChange: (value: string) => void;
  onAssigneeFilterChange: (value: ScheduleAssigneeFilter) => void;
  onTypeFilterChange: (value: ScheduleTypeFilter) => void;
  onVisibilityFilterChange: (value: ScheduleVisibilityFilter) => void;
  onToggleOpen: () => void;
  onClear: () => void;
}) {
  const filterFields = (
    <div
      className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3"
    >
      <label>
        <span className="sr-only">{t("scheduleAssignee")}</span>
        <select
          className="field h-10 rounded-xl"
          value={assigneeFilter}
          onChange={(event) =>
            onAssigneeFilterChange(
              event.target.value as ScheduleAssigneeFilter,
            )
          }
        >
          <option value="all">{t("scheduleAllAssignees")}</option>
          {assigneeUnavailable ? (
            <option value={assigneeFilter} disabled>{t("scheduleUnavailableAssignee")}</option>
          ) : null}
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.nickname}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="sr-only">{t("scheduleType")}</span>
        <select
          className="field h-10 rounded-xl"
          value={typeFilter}
          onChange={(event) =>
            onTypeFilterChange(event.target.value as ScheduleTypeFilter)
          }
        >
          {TYPE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {typeFilterLabel(value, t)}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="sr-only">{t("scheduleVisibility")}</span>
        <select
          className="field h-10 rounded-xl"
          value={visibilityFilter}
          onChange={(event) =>
            onVisibilityFilterChange(
              event.target.value as ScheduleVisibilityFilter,
            )
          }
        >
          {VISIBILITY_FILTERS.map((value) => (
            <option key={value} value={value}>
              {visibilityFilterLabel(value, t)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  const activeFilterNotice = hasActiveFilters ? (
    <div
      className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3"
    >
      <span className="truncate text-xs font-medium text-slate-500">
        <span role="status">{matchCount === null ? t("commonLoading") : t("scheduleItemCount", { count: matchCount })}</span>
      </span>
      <button
        type="button"
        className="min-h-11 shrink-0 text-sm font-semibold text-brand-600"
        onClick={onClear}
      >
        {t("scheduleClearFilters")}
      </button>
    </div>
  ) : null;

  return (
    <section className="mb-3 rounded-[18px] bg-white p-3" aria-label={t("scheduleSearch")}>
      <div className="flex items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">{t("scheduleSearch")}</span>
          <input
            className="field rounded-xl"
            value={searchText}
            maxLength={40}
            type="search" autoComplete="off" enterKeyHint="search"
            ref={inputRef}
            placeholder={t("scheduleSearchPlaceholder")}
            onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                onClose();
              }
            }}
            onChange={(event) => onSearchTextChange(event.target.value)}
          />
        </label>
        <button
          type="button"
          className={`min-h-11 shrink-0 rounded-xl px-3 text-sm font-semibold transition ${
            open || hasActiveFilters
              ? "bg-brand-50 text-brand-700 ring-1 ring-brand-100"
              : "bg-slate-50 text-slate-700 ring-1 ring-slate-200"
          }`}
          onClick={onToggleOpen}
          aria-expanded={open}
        >
          {hasActiveFilters ? t("scheduleFiltersActive") : t("scheduleFilters")}
        </button>
        <button type="button" className="tool-icon-button native-press" onClick={onClose} aria-label={t("commonCloseSearch")}>
          <XMarkIcon className="tool-icon" aria-hidden />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="choice-button" aria-pressed={assigneeFilter === currentMemberId}
          onClick={() => onAssigneeFilterChange(assigneeFilter === currentMemberId ? "all" : currentMemberId)}>
          {t("scheduleMineOnly")}
        </button>
        <button type="button" className="choice-button" aria-pressed={openOnly} onClick={onToggleOpenOnly}>
          {t("scheduleActiveOnly")}
        </button>
      </div>
      {open ? filterFields : null}
      {activeFilterNotice}
    </section>
  );
}

export function MyTodaySection({
  items,
  t,
  language,
  onOpen,
}: {
  items: ScheduleItem[];
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: (itemId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const preview = expanded ? items : items.slice(0, 2);

  return (
    <section className="mb-2 overflow-hidden rounded-2xl bg-white px-3">
      <div className="flex items-center gap-2">
        <CalendarDaysIcon className="h-6 w-6" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 py-1 text-sm font-semibold text-ink">
          {items.length ? t("scheduleMyToday") : t("scheduleMyTodayEmpty")}
        </h2>
        {items.length > 2 && (
          <button type="button" className="btn-ghost !px-2 !text-brand-800" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? t("commonShowLess") : t("scheduleMoreItems", { count: items.length - 2 })}
          </button>
        )}
      </div>
      {preview.map((item) => (
        <button
          key={item.id}
          type="button"
          className="flex min-h-11 w-full items-center gap-2 border-t border-stone-100 text-left text-sm font-medium text-ink hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
          onClick={() => onOpen(item.id)}
        >
          <span className="shrink-0 font-bold tabular-nums text-brand-700">
            {formatTime(item.starts_at, language)}
          </span>
          <span className="min-w-0 flex-1 truncate">{item.title}</span>
          {item.visibility === "private" ? <LockBadge /> : null}
          <ChevronRightIcon className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

function ScheduleEmptyState({
  hasActiveFilters,
  t,
  onQuickAdd,
}: {
  hasActiveFilters: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  onQuickAdd: () => void;
}) {
  return (
    <div className="section-card text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-50 text-2xl">
        {hasActiveFilters ? <MagnifyingGlassIcon className="h-6 w-6" aria-hidden /> : <CalendarDaysIcon className="h-8 w-8" aria-hidden />}
      </div>
      <h2 className="mt-3 text-base font-semibold text-slate-900">
        {hasActiveFilters
          ? t("scheduleSearchEmptyTitle")
          : t("scheduleNoPlanTitle")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-slate-500">
        {hasActiveFilters
          ? t("scheduleSearchEmptyDescription")
          : t("scheduleNoPlanDescription")}
      </p>
      <button type="button" className="btn-primary mt-4" onClick={onQuickAdd}>
        {t("scheduleNewForDay")}
      </button>
    </div>
  );
}

export function DayView({
  items,
  session,
  busy,
  hasActiveFilters,
  t,
  language,
  onOpen,
  onQuickAdd,
  onToggle,
  onDelete,
}: {
  items: ScheduleItem[];
  session: LocalSession;
  busy: string | null;
  hasActiveFilters: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: (itemId: string) => void;
  onQuickAdd: () => void;
  onToggle: (item: ScheduleItem) => void;
  onDelete: (item: ScheduleItem) => void;
}) {
  if (items.length === 0) {
    return (
      <ScheduleEmptyState
        hasActiveFilters={hasActiveFilters}
        t={t}
        onQuickAdd={onQuickAdd}
      />
    );
  }

  const open = items.filter((item) => item.status !== "done");
  const done = items.filter((item) => item.status === "done");
  const renderCard = (item: ScheduleItem) => (
    <ScheduleCard key={item.id} item={item} session={session} busy={busy === item.id} t={t}
      language={language} onOpen={() => onOpen(item.id)}
      onToggle={() => onToggle(item)} onDelete={() => onDelete(item)} />
  );
  return (
    <div className="flex flex-col gap-3">
      <button type="button" className="btn-secondary w-full" onClick={onQuickAdd}>
        {t("scheduleNewForDay")}
      </button>
      {open.map(renderCard)}
      {done.length > 0 && (
        <details open className="group">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-700">
            {t("scheduleStatusDone")} · {done.length}
          </summary>
          <div className="flex flex-col gap-3">{done.map(renderCard)}</div>
        </details>
      )}
    </div>
  );
}

export function WeekView({
  onSelectDay,
  onQuickAdd,
  groupedItems,
  visibleDays,
  session,
  busy,
  t,
  language,
  onOpen,
  onToggle,
  onDelete,
}: {
  onSelectDay: (day: Date) => void;
  onQuickAdd: (day: Date) => void;
  groupedItems: Map<string, ScheduleItem[]>;
  visibleDays: Date[];
  session: LocalSession;
  busy: string | null;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: (itemId: string) => void;
  onToggle: (item: ScheduleItem) => void;
  onDelete: (item: ScheduleItem) => void;
}) {
  return (
    <>
      {visibleDays.map((day) => {
        const dayItems = groupedItems.get(toDateKey(day)) ?? [];
        const holiday = localizedJapanHoliday(day, language);
        return (
          <section key={toDateKey(day)} className={dayItems.length
            ? "flex flex-col gap-2"
            : "flex flex-wrap items-center justify-between gap-2 border-t border-stone-200"}>
            <div className="flex flex-1 items-center gap-2">
              <h2 className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm font-semibold">
                <button type="button" onClick={() => onSelectDay(day)}
                  aria-label={t("schedulePickDay", { date: formatWeekDayTitle(day, language) })}
                  aria-current={toDateKey(day) === toDateKey(new Date()) ? "date" : undefined}
                  className="min-h-11 rounded-xl px-1 text-slate-700 aria-[current=date]:bg-brand-100 aria-[current=date]:text-brand-950">
                  {formatWeekDayTitle(day, language)}
                </button>
                {holiday ? <HolidayChip holiday={holiday} compact /> : null}
              </h2>
              {!dayItems.length && <span className="max-w-[48%] text-sm text-slate-600">{t("scheduleDayEmpty")}</span>}
              <button type="button" className="btn-ghost btn-icon shrink-0"
                onClick={() => onQuickAdd(day)}
                aria-label={t("scheduleAddOn", { date: formatWeekDayTitle(day, language) })}>
                <PlusIcon className="h-6 w-6" aria-hidden />
              </button>
            </div>
            {dayItems.length === 0 ? null : (
              dayItems.map((item) => (
                <ScheduleCard
                  key={item.id}
                  item={item}
                  session={session}
                  busy={busy === item.id}
                  t={t}
                  language={language}
                  onOpen={() => onOpen(item.id)}
                  onToggle={() => onToggle(item)}
                  onDelete={() => onDelete(item)}
                />
              ))
            )}
          </section>
        );
      })}
    </>
  );
}

function typeFilterLabel(
  value: ScheduleTypeFilter,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "all") return t("scheduleAllTypes");
  return itemTypeLabel(value, t);
}

function visibilityFilterLabel(
  value: ScheduleVisibilityFilter,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "all") return t("scheduleAllVisibility");
  if (value === "private") return t("scheduleVisibilityPrivate");
  return t("scheduleVisibilityFamily");
}

function formatWeekDayTitle(date: Date, language: string): string {
  return calendarLabel(date, language, "dayTitle");
}
