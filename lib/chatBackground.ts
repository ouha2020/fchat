"use client";

import { isSafeMediaRef } from "@/lib/mediaRefs";

const STORAGE_PREFIX = "family-chat:background:";

export const CHAT_BACKGROUND_CHANGED = "family-chat:background-changed";

export interface ChatBackgroundSource {
  mediaRef: string;
  messageId: string | null;
  legacy?: boolean;
}

export function getChatBackground(familyId: string, memberId?: string): ChatBackgroundSource | null {
  if (typeof window === "undefined") return null;
  try {
    if (memberId) {
      const own = window.localStorage.getItem(storageKey(familyId, memberId));
      if (own !== null) return parseChatBackgroundSource(own);
    }
    // Keep the original preference untouched. Resolve family-wide entries
    // against a message visible to this member before using them as media.
    const value = window.localStorage.getItem(storageKey(familyId));
    if (!value) return null;
    const source = parseChatBackgroundSource(value) ??
      (isSafeMediaRef(value) ? { mediaRef: value, messageId: null } : null);
    return source && memberId ? { ...source, legacy: true } : source;
  } catch {
    return null;
  }
}

export function setChatBackground(
  familyId: string,
  mediaRef: string,
  messageId: string | null = null,
  memberId?: string,
): boolean {
  if (typeof window === "undefined" || !isSafeMediaRef(mediaRef)) return false;
  return writePreference(familyId, memberId, JSON.stringify({ mediaRef, messageId }));
}

export function resetChatBackground(familyId: string, memberId: string): boolean {
  // An explicit default overrides the family-era preference for this member only.
  return writePreference(familyId, memberId, "default");
}

function writePreference(familyId: string, memberId: string | undefined, value: string): boolean {
  try {
    window.localStorage.setItem(storageKey(familyId, memberId), value);
    window.dispatchEvent(new CustomEvent(CHAT_BACKGROUND_CHANGED, { detail: { familyId } }));
    return true;
  } catch {
    return false;
  }
}

function storageKey(familyId: string, memberId?: string): string {
  return STORAGE_PREFIX + familyId + (memberId ? ":" + memberId : "");
}

function parseChatBackgroundSource(value: string): ChatBackgroundSource | null {
  try {
    const parsed = JSON.parse(value) as Partial<ChatBackgroundSource> | null;
    if (!parsed || typeof parsed.mediaRef !== "string") return null;
    if (!isSafeMediaRef(parsed.mediaRef)) return null;
    const messageId =
      typeof parsed.messageId === "string" && parsed.messageId.trim()
        ? parsed.messageId.trim()
        : null;
    return { mediaRef: parsed.mediaRef, messageId };
  } catch {
    return null;
  }
}
