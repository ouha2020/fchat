import type { Message } from "@/types/message";

const recalledFields = {
  content: null, image_url: null, audio_url: null, audio_duration_ms: null,
  latitude: null, longitude: null, address: null, map_url: null,
  effect_id: null, effect_caption: null, system_event_payload: null,
} satisfies Partial<Message>;
const recalledKeys = Object.keys(recalledFields) as (keyof typeof recalledFields)[];

// Keep ordering, audience and recall metadata. Never retain a second copy of
// the original content in a recalled row, even for old snapshots on disk.
export function redactRecalledMessage(message: Message): Message {
  if (!message.deleted_at || (!message.local_preview_url && !message.upload_status &&
      message.upload_progress == null && recalledKeys.every(key => message[key] == null))) return message;
  const { local_preview_url: _url, upload_status: _status, upload_progress: _progress, ...row } = message;
  return { ...row, ...recalledFields };
}

export function normalizeMessage(message: Message): Message {
  return redactRecalledMessage({
    ...message,
    family_seq: normalizeFamilySeq(message.family_seq),
    recipient_member_id: message.recipient_member_id ?? null,
    system_event_type: message.system_event_type ?? null,
    system_event_payload: message.system_event_payload ?? null,
    updated_at: messageUpdatedAt(message),
  });
}

export function messageUpdatedAt(message: Message): string {
  return message.updated_at ?? message.deleted_at ?? message.created_at ?? "1970-01-01T00:00:00.000Z";
}

export function normalizeFamilySeq(value: Message["family_seq"] | string | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
