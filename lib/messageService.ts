"use client";

import { getSupabase } from "./supabaseClient";
import type { LocalSession } from "./authLocal";
import { isSafeOutgoingMediaRef } from "@/lib/mediaRefs";
import { safeGoogleMapsUrl } from "@/lib/security";
import { uploadMediaViaApi } from "@/lib/uploadClient";
import {
  audioBlobSchema,
  imageFileSchema,
  textMessageSchema,
} from "@/lib/validationClient";
import type { Message, MessageType } from "@/types/message";
import { normalizeMessage } from "@/lib/messageNormalization";

const IMAGE_EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const AUDIO_EXT_BY_MIME: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
};

export async function listMessages(
  session: LocalSession,
  limit = 100,
  signal?: AbortSignal,
): Promise<Message[]> {
  const sb = getSupabase();
  const request = sb.rpc("list_messages_for_member", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_limit: limit,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return ((data ?? []) as Message[]).map(normalizeMessage).reverse();
}

export async function listMessagesBefore(
  session: LocalSession,
  beforeCreatedAt: string,
  beforeId: string,
  limit = 100,
): Promise<Message[]> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("list_messages_before", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_before_created_at: beforeCreatedAt,
    p_before_id: beforeId,
    p_limit: limit,
  });
  if (error) throw error;
  return ((data ?? []) as Message[]).map(normalizeMessage).reverse();
}

export async function listMessagesDelta(
  session: LocalSession,
  cursorUpdatedAt: string | null,
  cursorId: string | null,
  limit = 300,
): Promise<Message[]> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("list_messages_delta", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_cursor_updated_at: cursorUpdatedAt,
    p_cursor_id: cursorId,
    p_limit: limit,
  });
  if (error) throw error;
  return ((data ?? []) as Message[]).map(normalizeMessage);
}

export async function getMessageById(
  session: LocalSession,
  messageId: string,
  signal?: AbortSignal,
): Promise<Message | null> {
  const sb = getSupabase();
  const request = sb.rpc("get_message_for_member", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_message_id: messageId,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  const rows = (data ?? []) as Message[];
  const message = rows[0];
  return message ? normalizeMessage(message) : null;
}

export async function getMessagesByIds(
  session: LocalSession,
  messageIds: string[],
  signal?: AbortSignal,
): Promise<Message[]> {
  const uniqueIds = [...new Set(messageIds)].slice(0, 100);
  if (uniqueIds.length === 0) return [];

  const sb = getSupabase();
  const request = sb.rpc("get_messages_by_ids_for_member", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_message_ids: uniqueIds,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return ((data ?? []) as Message[]).map(normalizeMessage);
}

export async function listMessagesAfterSeq(
  session: LocalSession,
  afterSeq: number,
  limit = 300,
): Promise<Message[]> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("list_messages_after_seq", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_after_seq: Math.max(0, Math.floor(afterSeq)),
    p_limit: limit,
  });
  if (error) throw error;
  return ((data ?? []) as Message[]).map(normalizeMessage);
}

export async function markMessagesDelivered(
  session: LocalSession,
  messageIds: string[],
): Promise<void> {
  const ids = uniqueMessageIds(messageIds);
  if (ids.length === 0) return;

  const sb = getSupabase();
  const { error } = await sb.rpc("mark_messages_delivered", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_message_ids: ids,
  });
  if (error) throw error;
}

export async function markMessagesRead(
  session: LocalSession,
  messageIds: string[],
): Promise<void> {
  const ids = uniqueMessageIds(messageIds);
  if (ids.length === 0) return;

  const sb = getSupabase();
  const { error } = await sb.rpc("mark_messages_read", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_message_ids: ids,
  });
  if (error) throw error;
}

export async function getUnreadCount(session: LocalSession): Promise<number> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("get_unread_count_for_member", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
  });
  if (error) throw error;
  return typeof data === "number" ? data : Number(data ?? 0);
}

interface SendMessageInput {
  type: MessageType;
  content?: string | null;
  image_url?: string | null;
  audio_url?: string | null;
  audio_duration_ms?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  map_url?: string | null;
  effect_id?: string | null;
  effect_caption?: string | null;
  recipient_member_id?: string | null;
}

export async function sendMessage(
  session: LocalSession,
  input: SendMessageInput,
): Promise<string> {
  validateOutgoingMessage(input);
  const sb = getSupabase();
  const { data, error } = await sb.rpc("send_message", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_message_type: input.type,
    p_content: input.content ?? null,
    p_image_url: input.image_url ?? null,
    p_audio_url: input.audio_url ?? null,
    p_audio_duration_ms: input.audio_duration_ms ?? null,
    p_latitude: input.latitude ?? null,
    p_longitude: input.longitude ?? null,
    p_address: input.address ?? null,
    p_map_url: input.map_url ?? null,
    p_effect_id: input.effect_id ?? null,
    p_effect_caption: input.effect_caption ?? null,
    p_recipient_member_id: input.recipient_member_id ?? null,
  });
  if (error) throw error;
  return data as string;
}

export interface ChatImageUpload {
  url: string;
  /** The exact bytes uploaded (after client-side prepare/resize). */
  blob: Blob;
}

export async function uploadChatImage(
  session: LocalSession,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<ChatImageUpload> {
  const { prepareChatImage } = await import("@/lib/imageCompression");
  if (signal?.aborted) throw new Error("upload_cancelled");
  const preparedFile = await prepareChatImage(file);
  imageFileSchema.parse(preparedFile);
  const contentType = normalizeMime(preparedFile.type);
  const ext = IMAGE_EXT_BY_MIME[contentType];
  if (!ext) throw new Error("invalid_image_type");

  const form = new FormData();
  form.append("memberId", session.member_id);
  form.append("memberToken", session.member_token);
  form.append("file", preparedFile, `image.${ext}`);
  const url = await uploadMediaViaApi("/api/upload/image", form, { onProgress, signal });
  return { url, blob: preparedFile };
}

export async function deleteMessage(
  session: LocalSession,
  messageId: string,
): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("delete_message", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
    p_message_id: messageId,
  });
  if (error) throw error;
}

export async function uploadChatAudio(
  session: LocalSession,
  blob: Blob,
  mimeType: string,
  signal?: AbortSignal,
): Promise<string> {
  audioBlobSchema.parse(blob);
  const contentType = normalizeMime(mimeType);
  const ext = AUDIO_EXT_BY_MIME[contentType];
  if (!ext) throw new Error("invalid_audio_type");

  const file = new File([blob], `voice.${ext}`, { type: contentType });
  const form = new FormData();
  form.append("memberId", session.member_id);
  form.append("memberToken", session.member_token);
  form.append("file", file);
  return uploadMediaViaApi("/api/upload/audio", form, { signal });
}

function normalizeMime(mimeType: string): string {
  return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

function validateOutgoingMessage(input: SendMessageInput): void {
  switch (input.type) {
    case "text":
      textMessageSchema.parse(input.content ?? "");
      break;
    case "image":
      if (!isSafeOutgoingMediaRef(input.image_url)) {
        throw new Error("invalid_image_url");
      }
      if (input.content) textMessageSchema.parse(input.content);
      break;
    case "audio":
      if (!isSafeOutgoingMediaRef(input.audio_url)) {
        throw new Error("invalid_audio_url");
      }
      if (
        typeof input.audio_duration_ms !== "number" ||
        input.audio_duration_ms < 0 ||
        input.audio_duration_ms > 600000
      ) {
        throw new Error("invalid_audio_url");
      }
      if (input.content) textMessageSchema.parse(input.content);
      break;
    case "location":
      if (
        typeof input.latitude !== "number" ||
        typeof input.longitude !== "number" ||
        input.latitude < -90 ||
        input.latitude > 90 ||
        input.longitude < -180 ||
        input.longitude > 180
      ) {
        throw new Error("invalid_location");
      }
      if (input.map_url && !safeGoogleMapsUrl(input.map_url)) {
        throw new Error("invalid_location");
      }
      if (input.content) textMessageSchema.parse(input.content);
      break;
    default:
      throw new Error("invalid_message_type");
  }
}

function uniqueMessageIds(messageIds: string[]): string[] {
  return [...new Set(messageIds.filter(Boolean))].slice(0, 300);
}

export { normalizeMessage } from "@/lib/messageNormalization";
