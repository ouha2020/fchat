import type { LocalSession } from "@/lib/authLocal";
import type { ScheduleLookupIntent } from "@/lib/assistantIntentParser";
import type { AssistantActionCard, CreateAssistantActionCardInput } from "@/types/assistant";
import { sendScheduleCollaborationNotification } from "@/lib/scheduleCollaborationClient";
import { resolveScheduleCreationNotification } from "@/lib/scheduleCollaborationPolicy";
import type { ScheduleItem } from "@/types/schedule";

export {
  cancelAssistantActionCard,
  confirmAssistantActionCard,
  createAssistantActionCard,
  createAssistantActionCards,
  deleteAssistantActionCard,
  updateAssistantActionCard,
} from "@/lib/assistantActionService";

export function buildScheduleChangeCardInput(
  item: ScheduleItem,
  lookup: ScheduleLookupIntent,
  language: string,
  t: (key: string, vars?: Record<string, string | number>) => string,
): CreateAssistantActionCardInput {
  if (lookup.action === "cancel") {
    return {
      card_type: "schedule_cancel",
      title: item.title,
      summary: t("assistantScheduleCancelSummary", { title: item.title }),
      payload: {
        action: "cancel",
        schedule_item_id: item.id,
        original_text: lookup.originalText,
        source: "rule-parser",
        visibility: item.visibility,
      },
    };
  }

  const newStartsAt = lookup.newStartsAt ?? item.starts_at;
  const newEndsAt = shiftEndTime(item.starts_at, item.ends_at, newStartsAt);
  const newRemindAt = shiftReminderTime(item.starts_at, item.remind_at, newStartsAt);
  return {
    card_type: "schedule_update",
    title: item.title,
    summary: t("assistantScheduleUpdateSummary", {
      from: formatAssistantDateTime(item.starts_at, language),
      to: formatAssistantDateTime(newStartsAt, language),
    }),
    payload: {
      action: "update",
      schedule_item_id: item.id,
      title: item.title,
      note: item.note,
      item_type: item.item_type,
      visibility: item.visibility,
      assignee_member_id: item.assignee_member_id,
      starts_at: newStartsAt,
      ends_at: newEndsAt,
      remind_at: newRemindAt,
      original_text: lookup.originalText,
      source: "rule-parser",
    },
  };
}

function shiftEndTime(
  oldStartsAt: string,
  oldEndsAt: string | null,
  newStartsAt: string,
): string | null {
  if (!oldEndsAt) return null;
  const duration = new Date(oldEndsAt).getTime() - new Date(oldStartsAt).getTime();
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return new Date(new Date(newStartsAt).getTime() + duration).toISOString();
}

function shiftReminderTime(
  oldStartsAt: string,
  oldRemindAt: string | null,
  newStartsAt: string,
): string | null {
  if (!oldRemindAt) return null;
  const offset = new Date(oldStartsAt).getTime() - new Date(oldRemindAt).getTime();
  if (!Number.isFinite(offset) || offset < 0) return null;
  return new Date(new Date(newStartsAt).getTime() - offset).toISOString();
}

function formatAssistantDateTime(value: string, language: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : language, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export async function notifyAssistantScheduleConfirmed(
  session: LocalSession,
  card: AssistantActionCard,
  scheduleItemId: string | null | undefined,
): Promise<boolean> {
  if (
    card.card_type !== "reminder" &&
    card.card_type !== "schedule" &&
    card.card_type !== "todo"
  ) {
    return false;
  }
  if (!scheduleItemId) return false;
  const assigneeMemberId =
    typeof card.payload.assignee_member_id === "string" &&
    card.payload.assignee_member_id
      ? card.payload.assignee_member_id
      : session.member_id;
  const eventType = resolveScheduleCreationNotification({
    creator_member_id: session.member_id,
    assignee_member_id: assigneeMemberId,
    visibility: card.payload.visibility === "private" ? "private" : "family",
  });
  if (!eventType) return true;
  return sendScheduleCollaborationNotification(
    session,
    scheduleItemId,
    eventType,
  );
}
