"use client";

import { ChevronDownIcon } from "@heroicons/react/24/outline";
import { LockClosedIcon } from "@/components/ui/FamilyIcons";
import { useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import type { FamilyMember } from "@/types/member";
import type { ScheduleRecurrenceRule, ScheduleReminderOffset, ScheduleItemType, ScheduleVisibility } from "@/types/schedule";
import {
  type ScheduleFormState,
  scheduleInputIssue,
  reminderOffsetLabel,
  recurrenceLabel,
  addDays,
  toDateInput,
  toTimeInput,
} from "./schedulePresentation";

const REMINDER_OFFSETS: ScheduleReminderOffset[] = [0, 10, 30, 60, 1440];

export default function ScheduleFields({
  currentMemberId,
  editing = false,
  disabled,
  form,
  members,
  t,
  onChange,
}: {
  currentMemberId: string;
  editing?: boolean;
  disabled: boolean;
  form: ScheduleFormState;
  members: FamilyMember[];
  t: ReturnType<typeof useLanguage>["t"];
  onChange: (next: ScheduleFormState) => void;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(editing || !!form.note || form.recurrenceRule !== "none");
  const titleInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!editing) titleInput.current?.focus({ preventScroll: true });
  }, [editing]);
  const issue = scheduleInputIssue(form, members);
  const start = new Date(`${form.date}T${form.time}:00`);
  const end = new Date(`${form.endDate}T${form.endTime}:00`);
  const duration = (end.getTime() - start.getTime()) / 60000;
  const invalidEnd = issue === "scheduleEndIncomplete" || issue === "scheduleEndInvalid";
  function moveStart(date: string, time: string) {
    const next = { ...form, date, time };
    const nextStart = new Date(`${date}T${time}:00`);
    if (duration > 0 && Number.isFinite(nextStart.getTime())) {
      const nextEnd = new Date(nextStart.getTime() + duration * 60000);
      next.endDate = toDateInput(nextEnd);
      next.endTime = toTimeInput(nextEnd);
    }
    onChange(next);
  }
  return (
    <fieldset data-schedule-fields disabled={disabled} className="flex min-w-0 flex-col gap-3">
      <label>
        <span className="label">{t("scheduleFormTitle")}</span>
        <input
          className="field"
          ref={titleInput}
          value={form.title}
          maxLength={60}
          placeholder={t("scheduleTitlePlaceholder")}
          aria-invalid={!form.title.trim()}
          required
          onChange={(event) => onChange({ ...form, title: event.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">{t("scheduleType")}</span>
          <select
            className="field"
            value={form.itemType}
            onChange={(event) =>
              onChange({
                ...form,
                itemType: event.target.value as ScheduleItemType,
              })
            }
          >
            <option value="schedule">{t("scheduleTypeSchedule")}</option>
            <option value="todo">{t("scheduleTypeTodo")}</option>
            <option value="reminder">{t("scheduleTypeReminder")}</option>
          </select>
        </label>
        <label>
          <span className="label">{t("scheduleVisibility")}</span>
          <select
            className="field"
            value={form.visibility}
            onChange={(event) =>
              onChange({
                ...form,
                visibility: event.target.value as ScheduleVisibility,
              })
            }
          >
            <option value="family">{t("scheduleVisibilityFamily")}</option>
            <option value="private">{t("scheduleVisibilityPrivate")}</option>
          </select>
        </label>
      </div>
      {form.visibility === "private" ? (
        <p role="status" className="flex items-center gap-2 text-sm text-violet-800">
          <LockClosedIcon className="h-5 w-5" />{t("schedulePrivateHint")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {[0, 1].map((days) => {
          const date = toDateInput(addDays(new Date(), days));
          return (
            <button key={days} type="button" className="choice-button" aria-pressed={form.date === date}
              onClick={() => moveStart(date, form.time)}>{t(days ? "scheduleTomorrow" : "scheduleToday")}</button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">{t("scheduleDate")}</span>
          <input
            className="field"
            type="date"
            value={form.date}
            aria-invalid={issue === "scheduleStartInvalid"}
            onChange={(event) => moveStart(event.target.value, form.time)}
          />
        </label>
        <label>
          <span className="label">{t("scheduleTime")}</span>
          <input
            className="field"
            type="time"
            value={form.time}
            aria-invalid={issue === "scheduleStartInvalid"}
            onChange={(event) => moveStart(form.date, event.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {[30, 60].map((minutes) => (
          <button key={minutes} type="button" className="choice-button" aria-pressed={duration === minutes}
            disabled={!Number.isFinite(start.getTime())}
            onClick={() => {
              const next = new Date(start.getTime() + minutes * 60000);
              onChange({ ...form, endDate: toDateInput(next), endTime: toTimeInput(next) });
            }}>{t("scheduleDuration", { minutes })}</button>
        ))}
        {(form.endDate || form.endTime) && (
          <button type="button" className="choice-button"
            onClick={() => onChange({ ...form, endDate: "", endTime: "" })}>{t("scheduleNoEndTime")}</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">{t("scheduleEndDate")}</span>
          <input
            className="field"
            type="date"
            value={form.endDate}
            min={form.date}
            aria-invalid={invalidEnd}
            onChange={(event) =>
              onChange({ ...form, endDate: event.target.value })
            }
          />
        </label>
        <label>
          <span className="label">{t("scheduleEndTime")}</span>
          <input
            className="field"
            type="time"
            value={form.endTime}
            aria-invalid={invalidEnd}
            onChange={(event) =>
              onChange({ ...form, endTime: event.target.value })
            }
          />
        </label>
      </div>
      <div className="flex min-w-0 items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="label">{t("scheduleAssignee")}</span>
          <select
          className="field"
          value={form.assigneeMemberId}
          aria-invalid={issue === "scheduleMemberUnavailable"}
          onChange={(event) =>
            onChange({ ...form, assigneeMemberId: event.target.value })
          }
        >
          {!members.some((member) => member.id === form.assigneeMemberId) && (
            <option disabled value={form.assigneeMemberId}>{t("scheduleMemberUnavailable")}</option>
          )}
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.nickname}
            </option>
          ))}
        </select>
        </label>
        {members.some((member) => member.id === currentMemberId) && (
          <button type="button" className="choice-button mb-px shrink-0" aria-pressed={form.assigneeMemberId === currentMemberId}
            onClick={() => onChange({ ...form, assigneeMemberId: currentMemberId })}>
            {t("scheduleAssignMe")}
          </button>
        )}
      </div>
      <button type="button" className="flex min-h-11 items-center gap-2 border-t border-stone-100 pt-2 text-left text-sm font-semibold text-brand-800"
        aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(!advancedOpen)}>
        <span className="min-w-0 flex-1">
          <span className="block">{t("scheduleOptions")}</span>
          {!advancedOpen && (
            <span className="mt-1 block font-normal leading-5 text-slate-600">
              {[
                form.reminderOffsets.length ? form.reminderOffsets.map((o) => reminderOffsetLabel(o, t)).join(" · ") : t("scheduleReminderNone"),
                form.recurrenceRule !== "none" && recurrenceLabel(form.recurrenceRule, t),
                form.note.trim() && t("scheduleHasNote"),
              ].filter(Boolean).join(" · ")}
            </span>
          )}
        </span>
        <ChevronDownIcon className={advancedOpen ? "h-5 w-5 rotate-180" : "h-5 w-5"} aria-hidden />
      </button>
      {advancedOpen && <>
      <ReminderOffsetChips
        value={form.reminderOffsets}
        t={t}
        onChange={(reminderOffsets) => onChange({ ...form, reminderOffsets })}
      />
      <label>
        <span className="label">{t("scheduleRepeat")}</span>
        <select
          className="field"
          value={form.recurrenceRule}
          onChange={(event) =>
            onChange({
              ...form,
              recurrenceRule: event.target.value as ScheduleRecurrenceRule,
            })
          }
        >
          <option value="none">{t("scheduleRepeatNone")}</option>
          <option value="daily">{t("scheduleRepeatDaily")}</option>
          <option value="weekly">{t("scheduleRepeatWeekly")}</option>
          <option value="monthly">{t("scheduleRepeatMonthly")}</option>
        </select>
        {editing && <span className="field-hint block">{t("scheduleRepeatEditHelp")}</span>}
      </label>
      <label>
        <span className="label">{t("scheduleNote")}</span>
        <textarea
          className="field !min-h-24 resize-y"
          value={form.note}
          maxLength={500}
          onChange={(event) => onChange({ ...form, note: event.target.value })}
        />
      </label>
      </>}
      {issue && (form.title || editing) ? <p className="field-error-text" role="status">{t(issue)}</p> : null}
    </fieldset>
  );
}

function ReminderOffsetChips({
  value,
  t,
  onChange,
}: {
  value: ScheduleReminderOffset[];
  t: ReturnType<typeof useLanguage>["t"];
  onChange: (offsets: ScheduleReminderOffset[]) => void;
}) {
  function toggle(offset: ScheduleReminderOffset) {
    const next = value.includes(offset)
      ? value.filter((current) => current !== offset)
      : [...value, offset];
    onChange(next.sort((a, b) => a - b));
  }

  return (
    <div>
      <div className="flex min-h-11 items-center justify-between gap-1">
        <span className="label !mb-0">{t("scheduleReminder")}</span>
        {value.length > 0 && <button type="button" className="btn-ghost !px-2" onClick={() => onChange([])}>
          {t("scheduleClearReminders")}
        </button>}
      </div>
      <div className="flex flex-wrap gap-2">
        {REMINDER_OFFSETS.map((offset) => {
          const active = value.includes(offset);
          return (
            <button
              key={offset}
              type="button"
              aria-pressed={active}
              className="choice-button"
              onClick={() => toggle(offset)}
            >
              {reminderOffsetLabel(offset, t)}
            </button>
          );
        })}
      </div>
      {value.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">
          {t("scheduleReminderNone")}
        </p>
      ) : null}
    </div>
  );
}
