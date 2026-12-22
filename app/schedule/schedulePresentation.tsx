"use client";

import { calendarLabel } from "@/lib/format";
import { useLanguage } from "@/components/LanguageProvider";
import type { FamilyMember } from "@/types/member";
import type { ScheduleRecurrenceRule, ScheduleReminderOffset, ScheduleItemType, ScheduleVisibility } from "@/types/schedule";

export interface ScheduleFormState {
  title: string;
  note: string;
  itemType: ScheduleItemType;
  visibility: ScheduleVisibility;
  date: string;
  time: string;
  endDate: string;
  endTime: string;
  assigneeMemberId: string;
  reminderOffsets: ScheduleReminderOffset[];
  recurrenceRule: ScheduleRecurrenceRule;
}

export function scheduleInputIssue(form: ScheduleFormState, members: FamilyMember[]) {
  if (!form.title.trim()) return "error_schedule_title_required";
  const start = new Date(`${form.date}T${form.time}:00`);
  if (!Number.isFinite(start.getTime()) || toDateInput(start) !== form.date || toTimeInput(start) !== form.time)
    return "scheduleStartInvalid";
  if (!!form.endDate !== !!form.endTime) return "scheduleEndIncomplete";
  if (form.endDate) {
    const end = new Date(`${form.endDate}T${form.endTime}:00`);
    if (!(end > start) || toDateInput(end) !== form.endDate || toTimeInput(end) !== form.endTime)
      return "scheduleEndInvalid";
  }
  if (!members.some((member) => member.id === form.assigneeMemberId)) return "scheduleMemberUnavailable";
  return null;
}

export function LockBadge() {
  return (
    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-violet-50 text-violet-600 ring-1 ring-violet-100">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-3.5 w-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    </span>
  );
}

export function assigneeResponseLabel(
  value: string,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "accepted") return t("scheduleResponseAccepted");
  if (value === "declined") return t("scheduleResponseDeclined");
  return t("scheduleResponsePending");
}

export function responseBadgeClass(value: string): string {
  if (value === "accepted") {
    return "rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-100";
  }
  if (value === "declined") {
    return "rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-100";
  }
  return "rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-100";
}

export function reminderOffsetLabel(
  offset: ScheduleReminderOffset,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (offset === 0) return t("scheduleReminderAtTime");
  if (offset === 10) return t("scheduleReminderBefore10");
  if (offset === 30) return t("scheduleReminderBefore30");
  if (offset === 60) return t("scheduleReminderBefore60");
  return t("scheduleReminderBefore1440");
}

export function itemTypeLabel(
  type: ScheduleItemType,
  t: ReturnType<typeof useLanguage>["t"],
) {
  switch (type) {
    case "todo":
      return t("scheduleTypeTodo");
    case "reminder":
      return t("scheduleTypeReminder");
    default:
      return t("scheduleTypeSchedule");
  }
}

export function recurrenceLabel(
  rule: ScheduleRecurrenceRule,
  t: ReturnType<typeof useLanguage>["t"],
) {
  switch (rule) {
    case "daily":
      return t("scheduleRepeatDaily");
    case "weekly":
      return t("scheduleRepeatWeekly");
    case "monthly":
      return t("scheduleRepeatMonthly");
    default:
      return t("scheduleRepeatNone");
  }
}

export function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function toDateKey(date: Date): string {
  return toDateInput(date);
}

export function toDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toTimeInput(date: Date): string {
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${hour}:${minute}`;
}

export function formatTime(value: string, language: string): string {
  return calendarLabel(value, language, "time");
}

export function formatDate(value: string | Date, language: string): string {
  return calendarLabel(value, language, "day");
}
