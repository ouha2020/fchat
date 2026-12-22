import type { LocalSession } from "@/lib/authLocal";
import type { Message } from "@/types/message";

/**
 * Ordering, dedup/merge, and per-member visibility for the in-memory chat
 * message list. Extracted from the chat page so the rules that decide what a
 * family member sees — and in what order — are unit-testable.
 */

export function isAssistantCardSystemMessage(message: Message): boolean {
  const payload = message.system_event_payload ?? {};
  return (
    message.message_type === "system" &&
    (message.system_event_type === "assistant_card_created" ||
      message.system_event_type === "assistant_card_confirmed" ||
      message.system_event_type === "assistant_card_cancelled" ||
      (payload.actor_type === "assistant" &&
        typeof payload.card_id === "string" &&
        typeof payload.status === "string"))
  );
}

export function isAssistantScheduleActionDoneMessage(message: Message): boolean {
  const payload = message.system_event_payload ?? {};
  return (
    message.message_type === "system" &&
    message.system_event_type === "assistant_action_done" &&
    payload.actor_type === "assistant" &&
    typeof payload.schedule_item_id === "string"
  );
}

export function isMessageVisibleToSession(
  message: Message,
  activeSession: Pick<LocalSession, "family_id" | "member_id">,
): boolean {
  if (message.family_id !== activeSession.family_id) return false;
  if (isAssistantCardSystemMessage(message)) {
    return message.sender_member_id === activeSession.member_id;
  }
  if (
    isAssistantScheduleActionDoneMessage(message) &&
    !message.recipient_member_id
  ) {
    return message.sender_member_id === activeSession.member_id;
  }
  return (
    !message.recipient_member_id ||
    message.sender_member_id === activeSession.member_id ||
    message.recipient_member_id === activeSession.member_id
  );
}

export function filterVisibleMessages(
  rows: Message[],
  activeSession: LocalSession,
): Message[] {
  return rows.filter((message) =>
    isMessageVisibleToSession(message, activeSession),
  );
}

export function compareMessageTime(a: Message, b: Message) {
  return Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id);
}

export function sortMessagesByCreatedAt(rows: Message[]): Message[] {
  return [...rows].sort(compareMessageTime);
}

function revision(row: Message) {
  return Math.max(Date.parse(row.updated_at || row.created_at) || 0, Date.parse(row.deleted_at || "") || 0);
}

export function mergeMessageRevision(current: Message, message: Message): Message {
  const confirmsOptimistic = current.family_seq === null && typeof message.family_seq === "number" && !current.deleted_at;
  if ((current.deleted_at && !message.deleted_at) || (!confirmsOptimistic && revision(current) > revision(message))) {
    return current;
  }
  // A same-ID server snapshot must not erase an upload's client-only state.
  if (current.upload_status && !message.upload_status && !message.deleted_at) {
    return { ...message, upload_status: current.upload_status,
      upload_progress: current.upload_progress, local_preview_url: current.local_preview_url };
  }
  return message;
}

export function mergeMessagesById(existing: Message[], incoming: Message[]): Message[] {
  const byId = new Map(existing.map((message) => [message.id, message]));
  for (const message of incoming) {
    const current = byId.get(message.id);
    byId.set(message.id, current ? mergeMessageRevision(current, message) : message);
  }
  return sortMessagesByCreatedAt([...byId.values()]);
}

export function hasAssistantCardMessage(rows: Message[]): boolean {
  return rows.some(isAssistantCardSystemMessage);
}
