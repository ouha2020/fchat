"use client";


import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, createContext, startTransition, useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import AppLoading from "@/components/AppLoading";
import { ChatBubbleOvalLeftIcon } from "@heroicons/react/24/solid";
import {
  ArrowDownIcon, ArrowPathIcon,
  Bars2Icon, CalendarDaysIcon, CheckCircleIcon, Cog6ToothIcon, UserCircleIcon, UsersIcon,
  LockClosedIcon, MagnifyingGlassIcon, PhotoIcon, XMarkIcon,
} from "@heroicons/react/24/outline";
import dynamic from "next/dynamic";
import { foregroundInterval, inForeground } from "@/lib/foreground";
import Xiaoya, { XiaoyaGreeting } from "@/components/ui/Xiaoya";
import ChatInput, { type ChatComposerHandle } from "@/components/ChatInput";
import type { ChatTextDraft } from "@/lib/chatInputDraft";
import ChatMessageRow, { ChatThreadRows, type ChatMessageActions, useChatMessageActions, useRowSelection } from "@/components/ChatMessageRow";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import type { AssistantCardEdit } from "@/components/AssistantActionCard";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { useDialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import {
  cancelAssistantActionCard,
  confirmAssistantActionCard,
  createAssistantActionCard,
  createAssistantActionCards,
  deleteAssistantActionCard,
  listAssistantActionCards,
  updateAssistantActionCard,
} from "@/lib/assistantActionService";
import type { ScheduleLookupIntent } from "@/lib/assistantIntentParser";
import {
  CHAT_BACKGROUND_CHANGED,
  getChatBackground,
  setChatBackground,
} from "@/lib/chatBackground";
import { effectFromColumns, transformForSending, type Effect, detectEffect } from "@/lib/effects";
import { humanizeError } from "@/lib/errors";
import { restoreEntryMember } from "@/lib/documentMemberCheck";
import {
  dismissImportantNotification,
  getDismissedImportantIds,
  saveDismissedImportantIds,
} from "@/lib/importantNotificationPreference";
import {
  addImportantNotification,
  listImportantNotifications,
  removeImportantNotification,
} from "@/lib/importantNotificationService";
import { listMembers } from "@/lib/memberService";
import {
  MEMBER_PROFILE_CHANGED_EVENT,
  isMemberProfileChangedDetail,
  memberProfileChangedStorageKey,
  readMemberProfileChanged,
} from "@/lib/memberProfileEvents";
import { captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  watchMessageContext, type MessageCacheContext } from "@/lib/messageCacheLifecycle";
import { fileExtFromRef, triggerBlobDownload } from "@/lib/download";
import { redactRecalledMessage } from "@/lib/messageNormalization";
import {
  filterVisibleMessages,
  hasAssistantCardMessage,
  isMessageVisibleToSession,
} from "@/lib/messageList";
import { createChatTimeline } from "@/lib/chatTimeline";
import type { MessageSyncResult } from "@/lib/messageSync";
import { listMessagesDelta } from "@/lib/messageService";
import {
  deleteMessage,
  forceRefreshMessages,
  getMessageById,
  getMessagesByIds,
  hasCompletedTabFullSync,
  listMessagesBefore,
  loadCachedMessagesForSession,
  markMessagesDelivered,
  markMessagesRead,
  mergeRealtimeMessage,
  mergeRealtimeMessages,
  noteMessageCacheOpen,
  sendMessage,
  syncMessages,
  uploadChatAudio,
  uploadChatImage,
} from "@/lib/messageRepository";
import type { TranslationKey } from "@/lib/i18n";
import { getCurrentLocation, createGoogleMapUrl } from "@/lib/locationService";
import { createNotificationMessageLoader } from "@/lib/notificationMessageSync";
import {
  installAudioUnlock,
  playNotificationSound,
  vibrate,
} from "@/lib/notify";
import { requestMessagePush, watchMessagePush } from "@/lib/messagePushClient";
import { isUuid, safeGoogleMapsUrl } from "@/lib/security";
import type { RecordingResult } from "@/lib/recordingService";
import { sendScheduleCollaborationNotification } from "@/lib/scheduleCollaborationClient";
import { resolveScheduleCreationNotification } from "@/lib/scheduleCollaborationPolicy";
import { useMemberRealtime } from "@/lib/useMemberRealtime";
import { useIntentLink } from "@/components/ui/useIntentLink";
import { isSupabaseConfigured } from "@/lib/supabaseConfig";
import { withTimeout } from "@/lib/timeout";
import type { ImportantNotification } from "@/types/importantNotification";
import type {
  AssistantActionCard,
  CreateAssistantActionCardInput,
} from "@/types/assistant";
import type { CreateKeeperRequestInput } from "@/types/keeper";
import type { FamilyMember } from "@/types/member";
import type { Message } from "@/types/message";
import type { ScheduleItem } from "@/types/schedule";

const ChatActionMenuItems = dynamic(() => import("@/components/ChatActionMenuItems"), { ssr: false });
const ChatWallpaper = dynamic(() => import("@/components/ChatWallpaper"), { ssr: false });
const ChatSearch = dynamic(() => import("@/components/ChatSearch"), { ssr: false });
const ImportantNoticeBar = dynamic(() => import("@/components/ImportantNoticeBar"), { ssr: false });
const EffectOverlay = dynamic(() => import("@/components/EffectOverlay"), { ssr: false });
const KeeperRequestSheet = dynamic(() => import("@/components/KeeperRequestSheet"), { ssr: false });

const MESSAGE_FALLBACK_POLL_MS = 15_000;
const MESSAGE_SUBSCRIBED_POLL_MS = 30_000;
const MESSAGE_FULL_VERIFY_POLL_MS = 180_000;
const IMPORTANT_FALLBACK_POLL_MS = 30_000;
const METADATA_FALLBACK_POLL_MS = 120_000;
const INITIAL_CACHED_MESSAGE_LIMIT = 100;
// Keep the latest bubbles fully mounted, including room beyond a tall phone
// viewport. Older plain text can use the same anchors as paged history.
const RECENT_FULL_ROWS = 20;
const NEAR_BOTTOM_PX = 120;
const CACHED_MESSAGE_PAGE_SIZE = 100;
const REALTIME_BACKGROUND_DISCONNECT_MS = 120_000;
const REALTIME_BATCH_FLUSH_MS = 150;
const MESSAGE_DELIVERED_REPORT_DELAY_MS = 500;
const MESSAGE_READ_REPORT_DELAY_MS = 700;
const CHAT_DATA_TIMEOUT_MS = 15_000;
const REFRESH_PROGRESS_MIN_MS = 500;
const REFRESH_SUCCESS_MS = 2_000;
const REFRESH_PULL_DISTANCE_PX = 72;
const SCROLL_TOP_TOLERANCE_PX = 4;
type ChatRefreshState = "idle" | "refreshing" | "success" | "failed" | "locked" | "partial";

// Only allocate the next RPC's worth of IDs, even after a long offline gap.
function takePendingIds(pending: Set<string>, limit: number) {
  const ids: string[] = [];
  for (const id of pending) {
    pending.delete(id);
    ids.push(id);
    if (ids.length === limit) break;
  }
  return ids;
}

// The timeline already deduplicates rows. Keep a bounded window for
// immediate side effects without waking a background tab to prune it.
function rememberRecentId(ids: Set<string>, id: string) {
  ids.add(id);
  if (ids.size > 200) {
    const oldest = ids.values().next().value;
    if (oldest !== undefined) ids.delete(oldest);
  }
}
const ASSISTANT_REPLY_DELAY_MS = 850;
const MESSAGE_ACTION_MENU_MARGIN = 8;
const MESSAGE_ACTION_MENU_FALLBACK_WIDTH = 176;
const MESSAGE_ACTION_MENU_FALLBACK_HEIGHT = 220;
const MESSAGE_ACTION_MENU_MIN_VISIBLE_HEIGHT = 112;
const FillingAfter = createContext<string | null>(null);

function HistoryGap({ after, onFill }: { after: string; onFill: (id: string) => Promise<void> }) {
  const { t } = useLanguage();
  const fillingAfter = useContext(FillingAfter);
  return (
    <div className="flex justify-center">
      <button type="button" className="native-press min-h-11 max-w-full rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-900 ring-1 ring-stone-200"
        disabled={!!fillingAfter} onClick={() => void onFill(after)}>
        {t(fillingAfter === after ? "commonLoading" : "chatLoadBetween")}
      </button>
    </div>
  );
}

interface MessageRealtimeEvent {
  id: string;
  family_id: string;
  message_id: string;
  recipient_member_id: string | null;
  event_type: "insert" | "update";
  created_at: string;
}

interface ImportantNotificationRealtimeEvent {
  id: string;
  family_id: string;
  notification_id: string;
  message_id: string;
  event_type: "add" | "remove";
  created_at: string;
}

interface AssistantReplyPending {
  sourceMessageId: string;
  startedAt: number;
}

interface MessageActionMenuState {
  messageId: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  maxHeight: number;
}

interface ScheduleRealtimeEvent {
  id: string;
  family_id: string;
  schedule_item_id: string;
  recipient_member_id: string;
  event_type: "created" | "updated" | "status_changed" | "deleted" | "reminder_updated";
  created_at: string;
}

interface PushReceivedMessage {
  type?: string;
  familyId?: string | null;
  messageId?: string | null;
  openedFromNotification?: boolean;
  scheduleItemId?: string | null;
}

function scheduleAttentionStorageKey(session: Pick<LocalSession, "family_id" | "member_id">): string {
  return `family-chat:schedule-attention:${session.family_id}:${session.member_id}`;
}

function readScheduleAttentionDot(session: Pick<LocalSession, "family_id" | "member_id">): boolean {
  try {
    return window.localStorage.getItem(scheduleAttentionStorageKey(session)) === "1";
  } catch {
    return false;
  }
}

function writeScheduleAttentionDot(
  session: Pick<LocalSession, "family_id" | "member_id">,
  active: boolean,
) {
  try {
    const key = scheduleAttentionStorageKey(session);
    if (active) {
      window.localStorage.setItem(key, "1");
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Local attention state is only a visual hint.
  }
}

// Background sync can still populate the cache after the screen locks.
// A delivery receipt then makes the message ineligible for a pending Push.
function canReportChatReceipts() {
  return document.visibilityState === "visible" && !document.hidden &&
    window.location.pathname === "/chat";
}

function closeMessageNotifications({
  familyId,
  messageIds,
  closeAllForFamily = false,
}: {
  familyId: string;
  messageIds?: string[];
  closeAllForFamily?: boolean;
}): void {
  if (typeof navigator === "undefined") return;
  if (!("serviceWorker" in navigator)) return;
  const cleanMessageIds = (messageIds ?? []).filter(Boolean);
  if (!closeAllForFamily && cleanMessageIds.length === 0) return;

  const payload = {
    type: "family-chat:close-notifications",
    familyId,
    messageIds: cleanMessageIds,
    closeAllForFamily,
  };

  const controller = navigator.serviceWorker.controller;
  if (controller) {
    controller.postMessage(payload);
    return;
  }

  navigator.serviceWorker.ready
    .then((registration) => {
      registration.active?.postMessage(payload);
    })
    .catch(() => undefined);
}

function isRealtimeProblemStatus(status: string): boolean {
  return status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED";
}

function latestOrdinaryVisibleMessage(rows: Message[], currentMessageId?: string): Message | null {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const message = rows[index];
    if (!message || message.id === currentMessageId) continue;
    if (message.deleted_at) continue;
    if (message.recipient_member_id) continue;
    if (message.message_type === "system") continue;
    return message;
  }
  return null;
}

function getCopyableMessageText(message: Message): string | null {
  if (message.deleted_at) return null;
  if (message.message_type === "text") {
    const text = message.content?.trim();
    return text || null;
  }
  if (message.message_type === "location") {
    const mapUrl =
      safeGoogleMapsUrl(message.map_url) ??
      (message.latitude != null && message.longitude != null
        ? createGoogleMapUrl(message.latitude, message.longitude)
        : null);
    const parts = [message.address?.trim(), mapUrl].filter(Boolean);
    return parts.length > 0 ? parts.join("\n") : null;
  }
  return null;
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) throw new Error("copy_failed");
}

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function getMessageActionMenuPlacement({
  anchorX,
  anchorY,
  menuElement,
  composerElement,
}: {
  anchorX: number;
  anchorY: number;
  menuElement?: HTMLElement | null;
  composerElement?: HTMLElement | null;
}): Pick<MessageActionMenuState, "x" | "y" | "maxHeight"> {
  if (typeof window === "undefined") {
    return {
      x: anchorX,
      y: anchorY,
      maxHeight: MESSAGE_ACTION_MENU_FALLBACK_HEIGHT,
    };
  }

  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? window.innerWidth;
  const viewportHeight = viewport?.height ?? window.innerHeight;
  const viewportRight = viewportLeft + viewportWidth;
  const viewportBottom = viewportTop + viewportHeight;

  const safeLeft = viewportLeft + MESSAGE_ACTION_MENU_MARGIN;
  const safeTop = viewportTop + MESSAGE_ACTION_MENU_MARGIN;
  const safeRight = Math.max(
    safeLeft,
    viewportRight - MESSAGE_ACTION_MENU_MARGIN,
  );
  let safeBottom = Math.max(
    safeTop,
    viewportBottom - MESSAGE_ACTION_MENU_MARGIN,
  );

  const composerRect = composerElement?.getBoundingClientRect();
  if (composerRect) {
    const composerTop = composerRect.top;
    const composerBottom = composerRect.bottom;
    const composerIntersectsViewport =
      composerBottom > safeTop && composerTop < viewportBottom;
    const bottomAboveComposer = composerTop - MESSAGE_ACTION_MENU_MARGIN;
    if (
      composerIntersectsViewport &&
      bottomAboveComposer - safeTop >= MESSAGE_ACTION_MENU_MIN_VISIBLE_HEIGHT
    ) {
      safeBottom = Math.min(safeBottom, bottomAboveComposer);
    }
  }

  const availableWidth = Math.max(
    MESSAGE_ACTION_MENU_FALLBACK_WIDTH,
    safeRight - safeLeft,
  );
  const menuWidth = Math.min(
    Math.max(
      menuElement?.offsetWidth ?? MESSAGE_ACTION_MENU_FALLBACK_WIDTH,
      MESSAGE_ACTION_MENU_FALLBACK_WIDTH,
    ),
    availableWidth,
  );
  const availableHeight = Math.max(
    MESSAGE_ACTION_MENU_MIN_VISIBLE_HEIGHT,
    safeBottom - safeTop,
  );
  const menuHeight = Math.min(
    menuElement?.offsetHeight ?? MESSAGE_ACTION_MENU_FALLBACK_HEIGHT,
    availableHeight,
  );

  return {
    x: Math.round(
      clampNumber(anchorX, safeLeft, Math.max(safeLeft, safeRight - menuWidth)),
    ),
    y: Math.round(
      clampNumber(anchorY, safeTop, Math.max(safeTop, safeBottom - menuHeight)),
    ),
    maxHeight: Math.floor(availableHeight),
  };
}

function removeWhisperParamFromUrl(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.delete("whisper");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function setWhisperParamInUrl(memberId: string): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("whisper", memberId);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function removeKeeperParamFromUrl(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("keeper")) return;
  url.searchParams.delete("keeper");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function buildScheduleChangeCardInput(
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function assistantScheduleItemId(card: AssistantActionCard): string | null {
  if (card.result_schedule_item_id) return card.result_schedule_item_id;
  const payloadItemId = card.payload.schedule_item_id;
  return typeof payloadItemId === "string" && payloadItemId ? payloadItemId : null;
}

async function notifyAssistantScheduleConfirmed(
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

function AssistantReplyPendingBubble() {
  const { t } = useLanguage();
  return (
    <div className="flex w-full items-center gap-2 py-1" role="status">
      <Xiaoya className="h-9 w-9 bg-brand-50" />
      <span className="inline-flex min-h-11 items-center gap-2 rounded-[18px] rounded-tl-md bg-white px-3.5 py-2 text-sm text-slate-700">
        <span className="sr-only">{t("xiaoyaName")} </span>
        {t("assistantThinking")}
        <span className="flex items-center gap-1" aria-hidden>
          <span className="h-1.5 w-1.5 rounded-full bg-brand-400 motion-safe:animate-bounce [animation-delay:-0.2s]" />
          <span className="h-1.5 w-1.5 rounded-full bg-brand-400 motion-safe:animate-bounce [animation-delay:-0.1s]" />
          <span className="h-1.5 w-1.5 rounded-full bg-brand-400 motion-safe:animate-bounce" />
        </span>
      </span>
    </div>
  );
}

function ChatLoadingState() {
  return <AppLoading tone="chat" />;
}

function ChatLoadErrorState({
  message,
  onRetry,
  onBackHome,
}: {
  message: string;
  onRetry: () => void;
  onBackHome: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div
      className="chat-paper-bg flex items-center justify-center px-5 py-8"
      style={{ minHeight: "var(--chat-viewport-height, 100dvh)" }}
    >
      <section
        className="w-full max-w-sm rounded-[28px] bg-white/[0.92] p-5 text-center shadow-[0_18px_44px_rgba(70,62,48,0.12)] ring-1 ring-white/80"
        role="alert"
      >
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-base font-black text-rose-600 ring-1 ring-rose-100">
          !
        </div>
        <h1 className="mt-3 text-lg font-bold leading-7 text-slate-950">
          {t("chatLoadFailedTitle")}
        </h1>
        <p className="mt-2 break-words text-sm leading-6 text-slate-600">
          {message}
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            className="btn-primary native-press min-h-11 w-full"
            onClick={onRetry}
          >
            {t("chatRetry")}
          </button>
          <button
            type="button"
            className="btn-secondary native-press min-h-11 w-full"
            onClick={onBackHome}
          >
            {t("chatBackHome")}
          </button>
        </div>
      </section>
    </div>
  );
}

function ChatEmptyState() {
  const { t } = useLanguage();
  return (
    <div
      className="mx-auto flex w-full max-w-xs flex-col items-center justify-center px-5 py-10 text-center"
      role="status"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-base font-black text-brand-700 shadow-sm ring-1 ring-white/80">
        家
      </div>
      <p className="mt-3 text-sm font-semibold leading-6 text-slate-600">
        {t("chatEmpty")}
      </p>
    </div>
  );
}

function OlderMessagesLoadingIndicator() {
  const { t } = useLanguage();
  return (
    <div
      className="flex justify-center pb-2"
      role="status"
      aria-label={t("commonLoading")}
    >
      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-white/80 px-3 shadow-sm ring-1 ring-white/70">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400" />
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-300 [animation-delay:120ms]" />
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-300 [animation-delay:240ms]" />
      </span>
    </div>
  );
}

const readChatMembers = (session: LocalSession) => listMembers(session, { includeRemoved: true });

interface ChatReadOptions {
  mode?: "initial" | "background";
  stillWanted?: () => boolean;
  onFailure?: () => void;
}

// Only passive reads may share a pending request. A mutation, Realtime
// invalidation or manual retry always supersedes the earlier snapshot.
function useChatRead<T>(load: (session: LocalSession) => Promise<T>, apply: (value: T) => void) {
  const pending = useRef<{ context: MessageCacheContext; stillWanted?: () => boolean } | null>(null);
  useEffect(() => () => { pending.current = null; }, []);
  return useCallback(async (session: LocalSession, options: ChatReadOptions = {}) => {
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    const previous = pending.current;
    if (options.mode === "background" && previous && previous.context.version === context.version &&
        previous.context.generation === context.generation && messageIdentityMatches(previous.context.identity, session) &&
        (previous.stillWanted?.() ?? true)) return;
    const request = { context, stillWanted: options.stillWanted };
    pending.current = request;
    const wanted = () => pending.current === request && isMessageContextCurrent(context) &&
      (options.stillWanted?.() ?? true);
    const retire = () => { if (pending.current === request) pending.current = null; };
    const unwatch = watchMessageContext(context, retire);
    try {
      const read = load(session);
      // Manual refresh already has one deadline for its entire result.
      const rows = await (options.mode ? withTimeout(read, CHAT_DATA_TIMEOUT_MS) : read);
      if (wanted()) apply(rows);
    } catch (error) {
      if (wanted()) options.onFailure?.();
      throw error;
    } finally {
      unwatch();
      retire();
    }
  }, [load, apply]);
}

export default function ChatPage() {
  return (
    <Suspense fallback={<ChatLoadingState />}>
      <ChatContent />
    </Suspense>
  );
}

function ChatContent() {
  const dockLink = useIntentLink();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  const [session, setSession] = useState<LocalSession | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [timeline] = useState(createChatTimeline);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  // During a Link transition window.location can still point at /members.
  // Seed the audience from the destination before rendering an editable composer.
  // Only an explicit composer action can return a whisper to family mode.
  const [whisperTargetId, setWhisperTargetId] = useState(() => {
    const targets = searchParams.getAll("whisper");
    if (!targets.length) return null;
    // Empty or ambiguous links express private intent but identify no valid member.
    return targets.length === 1 && targets[0] ? targets[0] : "invalid-whisper";
  });
  const [keeperMode, setKeeperMode] = useState(() =>
    whisperTargetId === null && searchParams.get("keeper") === "1");
  const [keeperDraftText, setKeeperDraftText] = useState<string | null>(null);
  const [keeperSubmitting, setKeeperSubmitting] = useState(false);
  const [importantNotifications, setImportantNotifications] = useState<
    ImportantNotification[]
  >([]);
  const [assistantCards, setAssistantCards] = useState<AssistantActionCard[]>([]);
  const refreshMemberList = useChatRead(readChatMembers, setMembers);
  const refreshImportantNotifications = useChatRead(listImportantNotifications, setImportantNotifications);
  const refreshAssistantCards = useChatRead(listAssistantActionCards, setAssistantCards);
  const [assistantSubmittingCardId, setAssistantSubmittingCardId] =
    useState<string | null>(null);
  const [assistantReplyPending, setAssistantReplyPending] =
    useState<AssistantReplyPending | null>(null);
  const [scheduleAttentionDot, setScheduleAttentionDot] = useState(false);
  const [dismissedImportantIds, setDismissedImportantIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(
    null,
  );
  const [notificationTarget, setNotificationTarget] = useState<{
    id: string;
    focus?: boolean;
  } | null>(null);
  const [messageActionMenu, setMessageActionMenu] =
    useState<MessageActionMenuState | null>(null);
  const [loading, setLoading] = useState(true);
  const [finding, setFinding] = useState(false);
  const [offline, setOffline] = useState(false);
  const [refreshState, setRefreshState] = useState<ChatRefreshState>("idle");
  const manualRefreshRef = useRef<MessageCacheContext | null>(null);
  useEffect(() => {
    const sync = () => {
      setOffline(!navigator.onLine);
      if (navigator.onLine) return;
      // A disconnected request must not finish over a later retry.
      manualRefreshRef.current = null;
      setRefreshState(state => {
        if (state === "refreshing") return "failed";
        return state === "success" ? "idle" : state;
      });
    };
    sync();
    window.addEventListener("offline", sync);
    window.addEventListener("online", sync);
    return () => {
      window.removeEventListener("offline", sync);
      window.removeEventListener("online", sync);
    };
  }, []);
  const findButtonRef = useRef<HTMLButtonElement>(null);
  const familyButtonRef = useRef<HTMLButtonElement>(null);
  const familyMenuRef = useRef<HTMLDialogElement>(null);
  const [familyMenuOpen, setFamilyMenuOpen] = useState(false);
  useLayoutEffect(() => {
    if (familyMenuOpen) familyMenuRef.current?.showModal();
  }, [familyMenuOpen]);
  const [keyboardRaised, setKeyboardRaised] = useState(false);
  const [historyEnded, setHistoryEnded] = useState(false);
  // A single old notification is not a continuous page of history. Preserve
  // the boundary after it independently of the top-of-thread paging cursor.
  const [historyBreaks, setHistoryBreaks] = useState<Set<string>>(() => new Set());
  const [fillingAfter, setFillingAfter] = useState<string | null>(null);
  const fillingHistoryRef = useRef(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [firstNewId, setFirstNewId] = useState<string | null>(null);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [loadErrorSource, setLoadErrorSource] = useState<
    | { kind: "key"; key: TranslationKey }
    | { kind: "error"; error: unknown }
    | null
  >(null);
  const loadError = loadErrorSource
    ? loadErrorSource.kind === "key"
      ? t(loadErrorSource.key)
      : humanizeError(loadErrorSource.error, language) || t("chatLoadFailed")
    : null;
  const setLoadError = useCallback(
    (source: { kind: "key"; key: TranslationKey } | { kind: "error"; error: unknown } | null) => {
      setLoadErrorSource(source);
    },
    [],
  );
  const [retryNonce, setRetryNonce] = useState(0);
  const [wallpaper, setWallpaper] = useState<{
    family: string;
    member: string;
    source: ReturnType<typeof getChatBackground>;
  } | null>(null);
  const chatBackgroundSource = wallpaper && session && wallpaper.family === session.family_id &&
    wallpaper.member === session.member_id ? wallpaper.source : null;
  const [realtimeConnected, setRealtimeConnected] = useState(true);
  const realtime = useMemberRealtime();
  const messageSubscribedRef = useRef(false);
  const redirectCursor = useRef<MessageSyncResult["redirectCursor"]>(undefined);
  const chatHeadRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageActionMenuPanelRef = useRef<HTMLDivElement>(null);
  const messageActionMenuStateRef = useRef<MessageActionMenuState | null>(null);
  const messageActionMenuReturnFocusRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<ChatComposerHandle>(null);
  const chatComposerRef = useRef<HTMLDivElement>(null);
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const historyAnchorRef = useRef<string | null>(null);
  function releaseHistoryAnchor() {
    historyAnchorRef.current = null;
  }
  const pullStartRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const didInitialScrollRef = useRef(false);
  const forceImmediateBottomScrollRef = useRef(false);
  // Optimistic image upload bookkeeping: the picked File (for retry) and the
  // preview object URLs (to revoke), both keyed by the temporary message id.
  const pendingImageFilesRef = useRef<Map<string, File>>(new Map());
  const previewObjectUrlsRef = useRef<Map<string, string>>(new Map());
  const imageUploadsRef = useRef<Map<string, AbortController>>(new Map());
  const audioUploadRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const imageUploads = imageUploadsRef.current;
    return () => {
      imageUploads.forEach((controller) => controller.abort());
      imageUploads.clear();
      audioUploadRef.current?.abort();
      audioUploadRef.current = null;
    };
  }, [session?.member_id]);
  const audioDownloadingRef = useRef(false);
  const cacheExhaustedRef = useRef(false);
  const loadingOlderMessagesRef = useRef(false);
  const preserveScrollRef = useRef<{ row: HTMLElement; top: number } | null>(null);
  const suppressBottomScrollUntilRef = useRef(0);
  // Whether the user is within ~120px of the newest message. Auto-scroll to
  // bottom must not fire while they are reading history further up.
  const isNearBottomRef = useRef(true);
  const reachedHistoryStartRef = useRef(false);
  const bottomScrollTimeoutsRef = useRef<number[]>([]);
  const bottomScrollRequestRef = useRef(0);
  const firstLayoutRef = useRef<ResizeObserver | null>(null);
  const cancelBottomScroll = useCallback(() => {
    bottomScrollRequestRef.current += 1;
    firstLayoutRef.current?.disconnect();
    firstLayoutRef.current = null;
    bottomScrollTimeoutsRef.current.forEach((id) => window.clearTimeout(id));
    bottomScrollTimeoutsRef.current = [];
  }, []);

  // A queued animation frame can run before the browser delivers scroll.
  // Invalidate it on the gesture itself so the reader keeps their position.
  function handleHistoryGesture() {
    releaseHistoryAnchor();
    cancelBottomScroll();
  }

  const isIOSRef = useRef(false);
  const membersRef = useRef<FamilyMember[]>([]);
  useLayoutEffect(() => {
    membersRef.current = members;
  }, [members]);
  const messagesRef = useRef<Message[]>([]);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    const previewUrls = previewObjectUrlsRef.current;
    const files = pendingImageFilesRef.current;
    return () => {
      files.clear();
      previewUrls.forEach((url) => URL.revokeObjectURL(url));
      previewUrls.clear();
    };
  }, []);
  useEffect(() => {
    // Release after React removes the temporary bubble. Preserve the file and
    // its URL throughout upload and while retry is available.
    for (const [id, url] of previewObjectUrlsRef.current) {
      if (pendingImageFilesRef.current.has(id) || messageRefs.current.has(id)) continue;
      previewObjectUrlsRef.current.delete(id);
      URL.revokeObjectURL(url);
    }
  }, [messages]);
  const pendingRealtimeMessageIdsRef = useRef<Set<string>>(new Set());
  const realtimeBatchTimerRef = useRef<number | null>(null);
  const realtimeBatchRef = useRef<AbortController | null>(null);
  const pendingDeliveredMessageIdsRef = useRef<Set<string>>(new Set());
  const pendingReadMessageIdsRef = useRef<Set<string>>(new Set());
  const reportedDeliveredMessageIdsRef = useRef<Set<string>>(new Set());
  const reportedReadMessageIdsRef = useRef<Set<string>>(new Set());
  const deliveredReportTimerRef = useRef<number | null>(null);
  const readReportTimerRef = useRef<number | null>(null);
  const [effectShow, setEffectShow] = useState<{
    effect: Effect;
    key: string;
  } | null>(null);
  const triggeredEffectIdsRef = useRef<Set<string>>(new Set());
  const handleEffectDone = useCallback(() => setEffectShow(null), []);
  const tryTriggerEffect = useCallback((messageId: string, eff: Effect | null) => {
    if (!eff) return;
    if (triggeredEffectIdsRef.current.has(messageId)) return;
    rememberRecentId(triggeredEffectIdsRef.current, messageId);
    // Unique key per trigger forces React to unmount the previous overlay
    // so the CSS keyframes restart from 0.
    setEffectShow({ effect: eff, key: `${messageId}-${Date.now()}` });
  }, []);

  const highlightTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
  }, []);

  const scrollToMessage = useCallback((messageId: string) => {
    const el = messageRefs.current.get(messageId);
    if (!el) return;
    // Explicit history/notification targets take precedence over queued bottom-follow work.
    cancelBottomScroll();
    suppressBottomScrollUntilRef.current = Date.now() + 1500;
    isNearBottomRef.current = false;
    didInitialScrollRef.current = true;
    forceImmediateBottomScrollRef.current = false;
    preserveScrollRef.current = null;
    // At the history boundary, paging can prepend rows mid-animation and hide the target.
    el.scrollIntoView({ block: "center", behavior: "instant" });
    historyAnchorRef.current = messageId;
    setHighlightedMessageId(messageId);
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => {
      setHighlightedMessageId((current) =>
        current === messageId ? null : current,
      );
    }, 3000);
  }, [cancelBottomScroll]);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const previous = {
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      chatViewportHeight: html.style.getPropertyValue("--chat-viewport-height"),
      bodyOverflow: body.style.overflow,
      bodyHeight: body.style.height,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
    };
    const visualViewport = window.visualViewport;

    isIOSRef.current =
      /iP(ad|hone|od)/.test(window.navigator.userAgent) ||
      (window.navigator.platform === "MacIntel" &&
        window.navigator.maxTouchPoints > 1);

    let viewportFrame = 0;
    let settleTimer = 0;
    let lastViewportHeight = 0;
    let lastKeyboardRaised: boolean | undefined;

    const applyViewportHeight = () => {
      viewportFrame = 0;
      const rawHeight = visualViewport?.height ?? window.innerHeight;
      if (document.hidden || !Number.isFinite(rawHeight) || rawHeight <= 0) return;
      // Only collapse the shortcuts when the on-screen keyboard occupies the
      // viewport. A hardware keyboard, landscape or zoom keeps them available.
      const raised = visualViewport?.scale === 1 && window.innerHeight - rawHeight > 100;
      if (lastKeyboardRaised !== raised) {
        lastKeyboardRaised = raised;
        setKeyboardRaised(raised);
      }
      // In landscape the keyboard can leave less than 320px of usable space.
      const height = Math.max(raised ? 1 : 320, Math.round(rawHeight));
      if (height === lastViewportHeight) return;
      lastViewportHeight = height;
      html.style.setProperty("--chat-viewport-height", `${height}px`);
    };

    const updateViewportHeight = () => {
      if (viewportFrame || document.hidden) return;
      viewportFrame = window.requestAnimationFrame(applyViewportHeight);
    };

    const updateAfterTransition = () => {
      window.clearTimeout(settleTimer);
      if (document.hidden) {
        window.cancelAnimationFrame(viewportFrame);
        viewportFrame = 0;
        return;
      }
      updateViewportHeight();
      // WebKit can report pre-transition dimensions on focus and BFCache restore.
      settleTimer = window.setTimeout(updateViewportHeight, 250);
    };
    const onFieldFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) {
        updateAfterTransition();
      }
    };

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.height = "var(--chat-viewport-height, 100dvh)";
    body.style.overscrollBehavior = "none";
    updateViewportHeight();
    visualViewport?.addEventListener("resize", updateViewportHeight);
    visualViewport?.addEventListener("scroll", updateViewportHeight);
    window.addEventListener("resize", updateViewportHeight);
    window.addEventListener("orientationchange", updateAfterTransition);
    window.addEventListener("pageshow", updateAfterTransition);
    document.addEventListener("visibilitychange", updateAfterTransition);
    document.addEventListener("focusin", onFieldFocus);
    document.addEventListener("focusout", onFieldFocus);

    return () => {
      cancelBottomScroll();
      if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
      window.clearTimeout(settleTimer);
      visualViewport?.removeEventListener("resize", updateViewportHeight);
      visualViewport?.removeEventListener("scroll", updateViewportHeight);
      window.removeEventListener("resize", updateViewportHeight);
      window.removeEventListener("orientationchange", updateAfterTransition);
      window.removeEventListener("pageshow", updateAfterTransition);
      document.removeEventListener("visibilitychange", updateAfterTransition);
      document.removeEventListener("focusin", onFieldFocus);
      document.removeEventListener("focusout", onFieldFocus);
      if (previous.chatViewportHeight) {
        html.style.setProperty(
          "--chat-viewport-height",
          previous.chatViewportHeight,
        );
      } else {
        html.style.removeProperty("--chat-viewport-height");
      }
      html.style.overflow = previous.htmlOverflow;
      html.style.overscrollBehavior = previous.htmlOverscrollBehavior;
      body.style.overflow = previous.bodyOverflow;
      body.style.height = previous.bodyHeight;
      body.style.overscrollBehavior = previous.bodyOverscrollBehavior;
    };
  }, [cancelBottomScroll]);

  const handleReplayEffect = useCallback((m: Message) => {
    const eff = effectFromColumns(m.effect_id, m.effect_caption);
    if (!eff) return;
    // Brand new key forces EffectOverlay to unmount + remount, restarting
    // the CSS keyframes from frame 0 (same trick as the initial trigger).
    setEffectShow({ effect: eff, key: `replay-${m.id}-${Date.now()}` });
  }, []);

  // Notifications: background sound + title badge, controlled by the PWA push switch.
  const [unreadCount, setUnreadCount] = useState(0);
  const pushEnabledRef = useRef(false);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const resetTimeline = useCallback(() => {
    if (deliveredReportTimerRef.current) window.clearTimeout(deliveredReportTimerRef.current);
    if (readReportTimerRef.current) window.clearTimeout(readReportTimerRef.current);
    deliveredReportTimerRef.current = null;
    readReportTimerRef.current = null;
    pendingDeliveredMessageIdsRef.current.clear();
    pendingReadMessageIdsRef.current.clear();
    reportedDeliveredMessageIdsRef.current.clear();
    reportedReadMessageIdsRef.current.clear();
    notifiedIdsRef.current.clear();
    triggeredEffectIdsRef.current.clear();
    messagesRef.current = timeline.reset();
  }, [timeline]);
  useEffect(() => resetTimeline, [resetTimeline]);

  const sessionRef = useRef<LocalSession | null>(null);
  useEffect(() => {
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
    };
  }, [session]);
  useEffect(() => {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    const retire = () => {
      sessionRef.current = null;
      setSession(null);
      resetTimeline();
      setMessages([]);
      setHistoryBreaks(new Set());
      setNotificationTarget(null);
      setFirstNewId(null);
      router.replace("/");
    };
    if (!isMessageContextCurrent(context)) { retire(); return; }
    return watchMessageContext(context, retire);
  }, [router, session, resetTimeline]);
  useEffect(() => {
    if (!session) return;
    let lastAppliedProfileChange = "";

    const refreshMembers = () => {
      if (!inForeground()) return;
      refreshMemberList(session).catch(() => undefined);
    };

    const applyProfileChange = (detail: unknown): boolean => {
      if (!isMemberProfileChangedDetail(detail)) return false;
      if (detail.familyId !== session.family_id) return false;
      const changeKey = `${detail.memberId}:${detail.avatarUrl ?? ""}:${detail.updatedAt}`;
      if (changeKey === lastAppliedProfileChange) return false;
      lastAppliedProfileChange = changeKey;
      setMembers((current) => {
        let changed = false;
        const next = current.map((member) => {
          if (member.id !== detail.memberId) return member;
          if (member.avatar_url === detail.avatarUrl) return member;
          changed = true;
          return { ...member, avatar_url: detail.avatarUrl };
        });
        return changed ? next : current;
      });
      return true;
    };

    const syncStoredProfileChange = () => {
      applyProfileChange(readMemberProfileChanged(session.family_id));
      refreshMembers();
    };

    const handleProfileChange = (event: Event) => {
      const applied = applyProfileChange(
        (event as CustomEvent<unknown>).detail,
      );
      if (applied) refreshMembers();
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== memberProfileChangedStorageKey(session.family_id)) {
        return;
      }
      syncStoredProfileChange();
    };

    const handleVisible = () => {
      if (document.visibilityState === "visible") applyProfileChange(readMemberProfileChanged(session.family_id));
    };

    // The validated bootstrap owns the initial read. Only re-read on changes or resume.
    window.addEventListener(MEMBER_PROFILE_CHANGED_EVENT, handleProfileChange);
    window.addEventListener("focus", handleVisible);
    window.addEventListener("pageshow", handleVisible);
    window.addEventListener("storage", handleStorage);
    document.addEventListener("visibilitychange", handleVisible);
    return () => {
      window.removeEventListener(
        MEMBER_PROFILE_CHANGED_EVENT,
        handleProfileChange,
      );
      window.removeEventListener("focus", handleVisible);
      window.removeEventListener("pageshow", handleVisible);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, [pathname, session, refreshMemberList]);
  useEffect(() => {
    if (!session) {
      setScheduleAttentionDot(false);
      return;
    }
    setScheduleAttentionDot(readScheduleAttentionDot(session));
  }, [session]);
  useEffect(() => {
    pushEnabledRef.current = false;
    if (!session) return;
    return watchMessagePush(session, enabled => { pushEnabledRef.current = enabled; });
  }, [session]);

  const markScheduleAttention = useCallback((activeSession?: LocalSession | null) => {
    const targetSession = activeSession ?? sessionRef.current;
    if (!targetSession) return;
    setScheduleAttentionDot(true);
    writeScheduleAttentionDot(targetSession, true);
  }, []);

  const clearScheduleAttention = useCallback(() => {
    const targetSession = sessionRef.current;
    if (!targetSession) return;
    setScheduleAttentionDot(false);
    writeScheduleAttentionDot(targetSession, false);
  }, []);

  const handleIncomingMessageSideEffects = useCallback(
    (incoming: Message) => {
      const eff =
        effectFromColumns(incoming.effect_id, incoming.effect_caption) ??
        (incoming.message_type === "text" ? detectEffect(incoming.content) : null);
      tryTriggerEffect(incoming.id, eff);

      const activeSession = sessionRef.current;
      if (!isNearBottomRef.current && activeSession && incoming.sender_member_id &&
          incoming.sender_member_id !== activeSession.member_id && !incoming.deleted_at &&
          incoming.message_type !== "system") {
        setFirstNewId((id) => id ?? incoming.id);
      }
      if (
        activeSession &&
        incoming.sender_member_id &&
        !membersRef.current.some((m) => m.id === incoming.sender_member_id)
      ) {
        refreshMemberList(activeSession, { mode: "background" }).catch(() => undefined);
      }

      if (
        activeSession &&
        incoming.sender_member_id &&
        incoming.sender_member_id !== activeSession.member_id &&
        incoming.message_type !== "system" &&
        !incoming.deleted_at &&
        pushEnabledRef.current &&
        !notifiedIdsRef.current.has(incoming.id)
      ) {
        rememberRecentId(notifiedIdsRef.current, incoming.id);
        if (typeof document !== "undefined" && document.hidden) {
          playNotificationSound();
          setUnreadCount((c) => c + 1);
          vibrate(120);
        }
      }
    },
    [tryTriggerEffect, refreshMemberList],
  );

  const applyMessageRows = useCallback((next: Message[], context: MessageCacheContext) => {
    const activeSession = sessionRef.current;
    if (!activeSession || !messageIdentityMatches(activeSession, context.identity) || !isMessageContextCurrent(context)) return;
    const change = timeline.merge(filterVisibleMessages(next, activeSession));
    setMessages(change.rows);
    return change;
  }, [timeline]);

  const handleSyncedMessages = useCallback(
    (next: Message[]) => {
      const activeSession = sessionRef.current;
      if (!activeSession) return;
      const context = captureMessageCacheContext(activeSession);
      if (!isMessageContextCurrent(context)) return;
      const change = applyMessageRows(next, context);
      if (!change) return;
      change.added.forEach(handleIncomingMessageSideEffects);
      if (hasAssistantCardMessage(change.added) || hasAssistantCardMessage(change.updated)) {
        refreshAssistantCards(activeSession).catch(() => undefined);
      }
    },
    [applyMessageRows, handleIncomingMessageSideEffects, refreshAssistantCards],
  );

  // A redirect or a slow socket can leave a gap after the initial read.
  // Reconcile it once without advancing the ordered cursor.
  const catchUpRedirect = useCallback((owner: LocalSession) => {
    const cursor = redirectCursor.current;
    if (!cursor || !messageSubscribedRef.current || !inForeground()) return;
    redirectCursor.current = undefined;
    const context = captureMessageCacheContext(owner);
    if (!isMessageContextCurrent(context)) return;
    void listMessagesDelta(owner, cursor.cursorUpdatedAt, cursor.cursorId).then(async rows => {
      if (!rows.length || !isMessageContextCurrent(context) || sessionRef.current !== owner) return;
      const visible = filterVisibleMessages(rows, owner);
      handleSyncedMessages(visible);
      const merged = await mergeRealtimeMessages(owner, visible, context);
      if (sessionRef.current === owner) applyMessageRows(merged, context);
    }).catch(() => undefined);
  }, [applyMessageRows, handleSyncedMessages]);

  const cacheMessage = useCallback((owner: LocalSession, message: Message, context: MessageCacheContext) => {
    void mergeRealtimeMessage(owner, message, context)
      .then((next) => applyMessageRows(next, context))
      .catch(() => undefined);
  }, [applyMessageRows]);

  const flushDeliveredReports = useCallback(async () => {
    const activeSession = sessionRef.current;
    if (!activeSession || !canReportChatReceipts()) return;
    const context = captureMessageCacheContext(activeSession);
    if (!isMessageContextCurrent(context)) return;

    const ids = takePendingIds(pendingDeliveredMessageIdsRef.current, 300);
    if (ids.length === 0) return;

    try {
      await markMessagesDelivered(activeSession, ids);
    } catch {
      if (isMessageContextCurrent(context)) {
        timeline.retryReceipts(ids);
        ids.forEach((id) => reportedDeliveredMessageIdsRef.current.delete(id));
      }
    } finally {
      if (
        canReportChatReceipts() && isMessageContextCurrent(context) &&
        pendingDeliveredMessageIdsRef.current.size > 0 &&
        !deliveredReportTimerRef.current
      ) {
        deliveredReportTimerRef.current = window.setTimeout(() => {
          deliveredReportTimerRef.current = null;
          flushDeliveredReports().catch(() => undefined);
        }, MESSAGE_DELIVERED_REPORT_DELAY_MS);
      }
    }
  }, [timeline]);

  const flushReadReports = useCallback(async () => {
    const activeSession = sessionRef.current;
    if (!activeSession || !canReportChatReceipts()) return;
    const context = captureMessageCacheContext(activeSession);
    if (!isMessageContextCurrent(context)) return;

    const ids = takePendingIds(pendingReadMessageIdsRef.current, 300);
    if (ids.length === 0) return;

    try {
      await markMessagesRead(activeSession, ids);
      if (!canReportChatReceipts() || !isMessageContextCurrent(context)) return;
      closeMessageNotifications({
        familyId: activeSession.family_id,
        messageIds: ids,
      });
    } catch {
      if (isMessageContextCurrent(context)) {
        timeline.retryReceipts(ids);
        ids.forEach((id) => reportedReadMessageIdsRef.current.delete(id));
      }
    } finally {
      if (canReportChatReceipts() && isMessageContextCurrent(context) &&
          pendingReadMessageIdsRef.current.size > 0 && !readReportTimerRef.current) {
        readReportTimerRef.current = window.setTimeout(() => {
          readReportTimerRef.current = null;
          flushReadReports().catch(() => undefined);
        }, MESSAGE_READ_REPORT_DELAY_MS);
      }
    }
  }, [timeline]);

  const scheduleChatReceipts = useCallback(
    () => {
      const activeSession = sessionRef.current;
      if (!activeSession || !canReportChatReceipts()) return;

      timeline.takeReceipts().forEach((message) => {
        if (message.sender_member_id === activeSession.member_id) return;
        const delivered = reportedDeliveredMessageIdsRef.current.has(message.id);
        const read = reportedReadMessageIdsRef.current.has(message.id);
        if (delivered && read) return;
        if (!isMessageVisibleToSession(message, activeSession)) return;
        if (!delivered) {
          reportedDeliveredMessageIdsRef.current.add(message.id);
          pendingDeliveredMessageIdsRef.current.add(message.id);
        }
        if (!read) {
          reportedReadMessageIdsRef.current.add(message.id);
          pendingReadMessageIdsRef.current.add(message.id);
        }
      });

      if (pendingDeliveredMessageIdsRef.current.size && !deliveredReportTimerRef.current) {
        deliveredReportTimerRef.current = window.setTimeout(() => {
          deliveredReportTimerRef.current = null;
          flushDeliveredReports().catch(() => undefined);
        }, MESSAGE_DELIVERED_REPORT_DELAY_MS);
      }
      if (pendingReadMessageIdsRef.current.size && !readReportTimerRef.current) {
        readReportTimerRef.current = window.setTimeout(() => {
          readReportTimerRef.current = null;
          flushReadReports().catch(() => undefined);
        }, MESSAGE_READ_REPORT_DELAY_MS);
      }
    },
    [flushDeliveredReports, flushReadReports, timeline],
  );

  useEffect(() => {
    if (!session || messages.length === 0) return;
    scheduleChatReceipts();
  }, [messages, scheduleChatReceipts, session]);

  useEffect(() => {
    if (!session) return;
    const pause = () => {
      // Leave the pending IDs queued for the next visible chat session.
      if (deliveredReportTimerRef.current) window.clearTimeout(deliveredReportTimerRef.current);
      if (readReportTimerRef.current) window.clearTimeout(readReportTimerRef.current);
      deliveredReportTimerRef.current = null;
      readReportTimerRef.current = null;
    };
    const resume = () => {
      if (!canReportChatReceipts()) return pause();
      scheduleChatReceipts();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pagehide", pause);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
    };
  }, [scheduleChatReceipts, session]);

  useEffect(() => {
    if (!session) return;

    const closeCurrentFamilyNotifications = () => {
      if (document.visibilityState !== "visible") return;
      if (window.location.pathname !== "/chat") return;
      closeMessageNotifications({
        familyId: session.family_id,
        closeAllForFamily: true,
      });
    };

    closeCurrentFamilyNotifications();
    document.addEventListener("visibilitychange", closeCurrentFamilyNotifications);
    window.addEventListener("focus", closeCurrentFamilyNotifications);
    return () => {
      document.removeEventListener(
        "visibilitychange",
        closeCurrentFamilyNotifications,
      );
      window.removeEventListener("focus", closeCurrentFamilyNotifications);
    };
  }, [session]);

  const fetchRealtimeMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      const activeSession = sessionRef.current;
      if (!activeSession) return false;
      const context = captureMessageCacheContext(activeSession);
      const incoming = await getMessageById(activeSession, messageId);
      if (!isMessageContextCurrent(context)) return false;
      if (!incoming) return false;
      if (!isMessageVisibleToSession(incoming, activeSession)) return false;
      handleSyncedMessages([incoming]);
      const next = await mergeRealtimeMessage(activeSession, incoming, context);
      if (!isMessageContextCurrent(context)) return false;
      applyMessageRows(next, context);
      return true;
    },
    [applyMessageRows, handleSyncedMessages],
  );

  const flushRealtimeMessages = useCallback(async () => {
    const activeSession = sessionRef.current;
    if (!activeSession || realtimeBatchRef.current) return;
    const context = captureMessageCacheContext(activeSession);
    if (!isMessageContextCurrent(context)) return;

    const pendingIds = pendingRealtimeMessageIdsRef.current;
    const messageIds = takePendingIds(pendingIds, 100);
    if (!messageIds.length) return;

    const controller = new AbortController();
    realtimeBatchRef.current = controller;
    const active = () => realtimeBatchRef.current === controller &&
      sessionRef.current === activeSession && isMessageContextCurrent(context);
    const unwatch = watchMessageContext(context, () => controller.abort());
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const incoming = await getMessagesByIds(activeSession, messageIds, controller.signal);
      window.clearTimeout(timer);
      if (!active()) return;
      const batch = new Set(messageIds);
      const visible = incoming.filter((message) =>
        batch.has(message.id) && isMessageVisibleToSession(message, activeSession),
      );
      if (visible.length === 0) return;

      handleSyncedMessages(visible);
      const next = await mergeRealtimeMessages(activeSession, visible, context);
      if (!active()) return;
      applyMessageRows(next, context);
    } catch {
      if (!active() || !inForeground()) return;
      void syncMessages(activeSession, { onMessages: handleSyncedMessages }).catch(
        () => undefined,
      );
    } finally {
      window.clearTimeout(timer);
      unwatch();
      const resume = active();
      if (realtimeBatchRef.current === controller) realtimeBatchRef.current = null;
      if (resume && pendingIds.size > 0 && realtimeBatchTimerRef.current === null) {
        realtimeBatchTimerRef.current = window.setTimeout(() => {
          realtimeBatchTimerRef.current = null;
          flushRealtimeMessages().catch(() => undefined);
        }, 0);
      }
    }
  }, [applyMessageRows, handleSyncedMessages]);

  const scheduleRealtimeBatchFetch = useCallback(
    (messageId: string) => {
      pendingRealtimeMessageIdsRef.current.add(messageId);
      // Anchor the window to the first event so a flood cannot starve the batch.
      if (realtimeBatchTimerRef.current !== null || realtimeBatchRef.current) return;
      realtimeBatchTimerRef.current = window.setTimeout(() => {
        realtimeBatchTimerRef.current = null;
        flushRealtimeMessages().catch(() => undefined);
      }, REALTIME_BATCH_FLUSH_MS);
    },
    [flushRealtimeMessages],
  );

  const noteSingleMessage = useCallback((message: Message) => {
    const rows = messagesRef.current;
    if (rows.length && (Date.parse(message.created_at) > Date.parse(rows[rows.length - 1].created_at) ||
        rows.some(row => row.id === message.id))) return;
    setHistoryBreaks(previous => new Set(previous).add(message.id));
  }, []);

  const fetchPushMessageNow = useMemo(
    () => createNotificationMessageLoader({
      getSession: () => sessionRef.current,
      onMessage: (message) => {
        noteSingleMessage(message);
        handleSyncedMessages([message]);
        setLoadError(null);
        setLoading(false);
      },
    }),
    [handleSyncedMessages, noteSingleMessage, setLoadError],
  );

  useEffect(() => {
    if (!session) return;
    if (!("serviceWorker" in navigator)) return;

    const syncVisibleMessages = () => {
      if (document.visibilityState !== "visible") return;
      syncMessages(session, { onMessages: handleSyncedMessages }).catch(
        () => undefined,
      );
    };

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data as PushReceivedMessage | null;
      if (!data) return;

      if (data.type === "family-chat:schedule-reminder") {
        if (data.familyId && data.familyId !== session.family_id) return;
        markScheduleAttention(session);
        return;
      }
      if (data.type !== "family-chat:push-received") return;
      if (data.familyId !== session.family_id) return;
      if (window.location.pathname !== "/chat") return;

      if (data.messageId) {
        if (!isUuid(data.messageId)) return;
        const targetId = new URLSearchParams(window.location.search).get("mid");
        if (data.openedFromNotification === true) {
          const targetUrl = new URL(window.location.href);
          targetUrl.searchParams.set("mid", data.messageId);
          window.history.replaceState(null, "", targetUrl);
          setNotificationTarget({ id: data.messageId });
        } else if (targetId === data.messageId) {
          setNotificationTarget({ id: data.messageId });
        }
        fetchPushMessageNow(data.messageId)
          .then((fetched) => { if (!fetched) syncVisibleMessages(); })
          .catch(syncVisibleMessages);
        return;
      }

      syncVisibleMessages();
    };

    navigator.serviceWorker.addEventListener(
      "message",
      handleServiceWorkerMessage,
    );
    return () => {
      navigator.serviceWorker.removeEventListener(
        "message",
        handleServiceWorkerMessage,
      );
    };
  }, [fetchPushMessageNow, handleSyncedMessages, markScheduleAttention, session]);

  useEffect(() => {
    if (!session) {
      setWallpaper(null);
      return;
    }

    const syncBackground = () => {
      const source = getChatBackground(session.family_id, session.member_id);
      setWallpaper((current) =>
        current && current.family === session.family_id && current.member === session.member_id &&
        current.source?.messageId === source?.messageId && current.source?.mediaRef === source?.mediaRef &&
        current.source?.legacy === source?.legacy ? current :
          { family: session.family_id, member: session.member_id, source });
    };

    syncBackground();
    window.addEventListener("storage", syncBackground);
    window.addEventListener("focus", syncBackground);
    window.addEventListener(CHAT_BACKGROUND_CHANGED, syncBackground);
    return () => {
      window.removeEventListener("storage", syncBackground);
      window.removeEventListener("focus", syncBackground);
      window.removeEventListener(CHAT_BACKGROUND_CHANGED, syncBackground);
    };
  }, [session]);

  // Unlock AudioContext on the first user interaction so later pings can play.
  useEffect(() => installAudioUnlock(), []);

  // Clear the title badge when the tab regains focus.
  useEffect(() => {
    function onVisibility() {
      if (!document.hidden) {
        setUnreadCount(0);
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!session) {
      setRealtimeConnected(true);
      return;
    }

    let disconnectTimer: number | undefined;
    let pendingResume: number | undefined;
    let lastFull = Date.now();
    let lastMessages = lastFull;
    let lastImportant = lastFull;
    let lastMetadata = lastFull;
    let retired = false;
    // A failed first page may leave the error screen mounted even after
    // a later foreground sync succeeds, including for an empty family.
    const refreshMessages = (forceFullRefresh: boolean) => {
      const context = captureMessageCacheContext(session);
      if (!isMessageContextCurrent(context)) return;
      void syncMessages(session, { forceFullRefresh, onMessages: handleSyncedMessages })
        .then(result => {
          if (!retired && result.status === "synced" && isMessageContextCurrent(context)) setLoadError(null);
        }).catch(() => undefined);
    };
    const refresh = (resuming: boolean) => {
      if (!inForeground()) return;
      const now = Date.now();
      if (now - lastFull >= MESSAGE_FULL_VERIFY_POLL_MS) {
        lastFull = now;
        lastMessages = now;
        refreshMessages(true);
      } else if (resuming || !messageSubscribedRef.current || now - lastMessages >= MESSAGE_SUBSCRIBED_POLL_MS) {
        lastMessages = now;
        refreshMessages(false);
      }
      if (resuming || now - lastImportant >= IMPORTANT_FALLBACK_POLL_MS) {
        lastImportant = now;
        refreshImportantNotifications(session, { mode: "background" }).catch(() => undefined);
        refreshAssistantCards(session, { mode: "background" }).catch(() => undefined);
      }
      if (resuming || now - lastMetadata >= METADATA_FALLBACK_POLL_MS) {
        lastMetadata = now;
        refreshMemberList(session, { mode: "background" }).catch(() => undefined);
      }
    };
    const updateConnection = () => {
      window.clearTimeout(pendingResume);
      pendingResume = undefined;
      if (!navigator.onLine) {
        setRealtimeConnected(false);
        return;
      }
      if (document.visibilityState !== "visible") {
        disconnectTimer ??= window.setTimeout(() => {
          disconnectTimer = undefined;
          if (document.visibilityState !== "visible") setRealtimeConnected(false);
        }, REALTIME_BACKGROUND_DISCONNECT_MS);
        return;
      }
      window.clearTimeout(disconnectTimer);
      disconnectTimer = undefined;
      setRealtimeConnected(true);
      // A single transition can dispatch visibility, focus, pageshow and online.
      pendingResume = window.setTimeout(() => {
        pendingResume = undefined;
        refresh(true);
      }, 60);
    };

    // Bootstrap owns the first read. Keep the full verification deadline
    // across short background stays, even if every stay interrupts a poll.
    if (inForeground()) setRealtimeConnected(true);
    else updateConnection();
    const poll = foregroundInterval(() => {
      if (pendingResume === undefined) refresh(false);
    }, MESSAGE_FALLBACK_POLL_MS);
    document.addEventListener("visibilitychange", updateConnection);
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    window.addEventListener("focus", updateConnection);
    window.addEventListener("pageshow", updateConnection);
    return () => {
      retired = true;
      window.clearTimeout(pendingResume);
      window.clearTimeout(disconnectTimer);
      poll();
      document.removeEventListener("visibilitychange", updateConnection);
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
      window.removeEventListener("focus", updateConnection);
      window.removeEventListener("pageshow", updateConnection);
    };
  }, [
    handleSyncedMessages,
    refreshAssistantCards,
    refreshImportantNotifications,
    refreshMemberList,
    setLoadError,
    session,
  ]);

  useEffect(() => {
    if (refreshState !== "success") return;
    const timer = window.setTimeout(() => setRefreshState("idle"), REFRESH_SUCCESS_MS);
    return () => window.clearTimeout(timer);
  }, [refreshState]);

  // Only explicit refreshes announce progress. Pull, menu and retry share one request.
  const refreshChatData = useCallback(async () => {
    if (!session || manualRefreshRef.current) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    if (!navigator.onLine) {
      setRefreshState("failed");
      return;
    }
    manualRefreshRef.current = context;
    setRefreshState("refreshing");
    const progress = new Promise<void>(resolve => window.setTimeout(resolve, REFRESH_PROGRESS_MIN_MS));
    // Apply each read as it arrives, especially a change to the whisper recipient.
    const applyCurrent = <T,>(apply: (value: T) => void) => (value: T) => {
      if (manualRefreshRef.current === context && isMessageContextCurrent(context)) apply(value);
    };
    const manual = { stillWanted: () => manualRefreshRef.current === context };
    const results = await withTimeout(
      Promise.allSettled([
        forceRefreshMessages(session, applyCurrent(handleSyncedMessages)),
        refreshMemberList(session, manual),
        refreshImportantNotifications(session, manual),
        refreshAssistantCards(session, manual),
      ]),
      CHAT_DATA_TIMEOUT_MS,
    ).catch(() => null);
    await progress;
    if (manualRefreshRef.current !== context) return;
    manualRefreshRef.current = null;
    if (!isMessageContextCurrent(context)) return;

    // Failed and locked syncs may also return cached messages. Only synced is fresh.
    if (!navigator.onLine || !results || results[0].status !== "fulfilled") {
      setRefreshState("failed");
    } else if (results[0].value.status === "synced") {
      setRefreshState(results.some(result => result.status === "rejected") ? "partial" : "success");
    } else {
      setRefreshState(results[0].value.status === "locked" ? "locked" : "failed");
    }
  }, [handleSyncedMessages, session, refreshMemberList, refreshImportantNotifications, refreshAssistantCards]);

  const fillHistoryBreak = useCallback(async (afterId: string) => {
    const activeSession = sessionRef.current;
    const rows = messagesRef.current;
    const index = rows.findIndex(row => row.id === afterId);
    const before = rows[index + 1];
    if (!activeSession || index < 0 || !before || fillingHistoryRef.current) return;
    const context = captureMessageCacheContext(activeSession);
    if (!isMessageContextCurrent(context)) return;
    fillingHistoryRef.current = true;
    setFillingAfter(afterId);
    try {
      // Page backwards from the newer side, never from the isolated target.
      // A new click can request another page without fetching years of chat.
      const page = await listMessagesBefore(activeSession, before.created_at, before.id, CACHED_MESSAGE_PAGE_SIZE);
      if (!isMessageContextCurrent(context)) return;
      const overlap = page.findIndex(row => row.id === afterId);
      const between = filterVisibleMessages(page.slice(overlap + 1), activeSession);
      if (between.length) {
        setMessages(timeline.merge(between).rows);
      }
      if (overlap >= 0 || page.length < CACHED_MESSAGE_PAGE_SIZE) {
        setHistoryBreaks(previous => {
          const next = new Set(previous);
          next.delete(afterId);
          return next;
        });
      }
    } catch {
      if (isMessageContextCurrent(context)) toast.error(t("chatHistoryError"));
    } finally {
      fillingHistoryRef.current = false;
      if (isMessageContextCurrent(context)) setFillingAfter(null);
    }
  }, [t, toast, timeline]);

  const loadOlderMessages = useCallback(async () => {
    const activeSession = sessionRef.current;
    const scroller = scrollRef.current;
    if (!activeSession || !scroller || loadingOlderMessagesRef.current || reachedHistoryStartRef.current) return;
    const context = captureMessageCacheContext(activeSession);

    loadingOlderMessagesRef.current = true;
    setLoadingOlderMessages(true);
    suppressBottomScrollUntilRef.current = Date.now() + 1200;

    // Record the first row before the loading indicator changes its position.
    // Publish the anchor only at prepend so a live event cannot consume it.
    const first = messagesRef.current[0];
    const row = first && messageRefs.current.get(first.id);
    const offset = row ? row.getBoundingClientRect().top + scroller.scrollTop : 0;
    function prepend(batch: Message[]) {
      const { rows, added } = timeline.merge(batch, true);
      if (!added.length) {
        setMessages(rows);
        return false;
      }
      if (row && scrollRef.current && scrollRef.current === scroller) {
        preserveScrollRef.current = { row, top: offset - scrollRef.current.scrollTop };
      }
      setMessages(rows);
      return true;
    }

    try {
      // Page from the same anchor as the server. A failed cache read does
      // not mark the cache exhausted, so an offline retry can still work.
      if (first && !cacheExhaustedRef.current) {
        const cached = await loadCachedMessagesForSession(activeSession, CACHED_MESSAGE_PAGE_SIZE, context, first)
          .catch(() => null);
        if (!isMessageContextCurrent(context)) return;
        if (cached) {
          const added = prepend(filterVisibleMessages(cached, activeSession));
          cacheExhaustedRef.current = !added || cached.length < CACHED_MESSAGE_PAGE_SIZE;
          if (added) return;
        }
      }
      const currentMessages = messagesRef.current;

      // The local cache is exhausted (it only retains recent messages) —
      // back-fill older history from the server, keyset-paged from the
      // oldest message currently in view.
      const oldest = currentMessages[0];
      if (!oldest || reachedHistoryStartRef.current) {
        preserveScrollRef.current = null;
        return;
      }
      const older = await listMessagesBefore(
        activeSession,
        oldest.created_at,
        oldest.id,
        CACHED_MESSAGE_PAGE_SIZE,
      );
      if (!isMessageContextCurrent(context)) return;
      if (older.length < CACHED_MESSAGE_PAGE_SIZE) {
        reachedHistoryStartRef.current = true;
        setHistoryEnded(true);
      }
      prepend(filterVisibleMessages(older, activeSession));
    } catch {
      if (isMessageContextCurrent(context)) {
        preserveScrollRef.current = null;
        toast.error(t("chatHistoryError"));
      }
    } finally {
      if (isMessageContextCurrent(context)) {
        loadingOlderMessagesRef.current = false;
        setLoadingOlderMessages(false);
      }
    }
  }, [t, toast, timeline]);

  // Title badge for unread count.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const base = t("appTitle");
    document.title = unreadCount > 0 ? `(${unreadCount}) ${base}` : base;
  }, [t, unreadCount]);

  // Bootstrap: validate session, then load data.
  useEffect(() => {
    let cancelled = false;
    const reconnect = new AbortController();
    async function run() {
      setLoading(true);
      setRefreshState("idle");
      setLoadError(null);
      if (!isSupabaseConfigured()) {
        setLoading(false);
        return;
      }
      const local = loadSession();
      if (!local) {
        setLoading(false);
        router.replace("/");
        return;
      }
      const context = captureMessageCacheContext(local);
      // The regular foreground poller needs an authenticated session. Bridge
      // only a failed validation, including an online event racing its error.
      let failed = false;
      let reconnected = false;
      const retryIfReady = () => {
        if (!failed || !reconnected || !inForeground() || cancelled || !isMessageContextCurrent(context)) return;
        reconnect.abort();
        setRetryNonce(value => value + 1);
      };
      const options = { signal: reconnect.signal };
      window.addEventListener("online", () => { reconnected = true; retryIfReady(); }, options);
      document.addEventListener("visibilitychange", retryIfReady, options);
      if (navigator.onLine === false) {
        failed = true;
        setLoadError({ kind: "key", key: "chatRefreshOffline" });
        setLoading(false);
        return;
      }
      // Start IndexedDB preload alongside remote validation, but never commit
      // cached rows to state until validate_member confirms active membership.
      const cachedPromise = loadCachedMessagesForSession(
        local,
        INITIAL_CACHED_MESSAGE_LIMIT,
        context,
      ).catch(() => [] as Message[]);
      let fresh: LocalSession | null = null;
      let firstPage: Promise<MessageSyncResult | undefined> | undefined;
      try {
        const restored = await restoreEntryMember("/chat", local, context);
        if (cancelled || !isMessageContextCurrent(context)) return;
        if (restored.status === "expired") {
          reconnect.abort();
          clearSession();
          setSession(null);
          setLoadError({ kind: "key", key: "chatSessionExpired" });
          setLoading(false);
          return;
        }
        if (restored.status === "recoverable_error") {
          failed = true;
          setLoadError({ kind: "error", error: restored.error });
          setLoading(false);
          retryIfReady();
          return;
        }
        reconnect.abort();
        fresh = restored.session;
        firstPage = restored.firstPage;
        saveSession(fresh);
        setSession(fresh);
        cacheExhaustedRef.current = false;
        noteMessageCacheOpen(fresh).catch(() => undefined);
      } catch (err) {
        if (!cancelled && isMessageContextCurrent(context)) {
          setLoadError({ kind: "error", error: err });
          setLoading(false);
        }
        return;
      }

      let loadingInitialPage = true;
      let pagePublished = false;
      const publishPage = (visible: Message[]) => {
        // Merge once in arrival order. Yield only on a large first mount.
        // Corrections to an existing snapshot (including recalls) stay urgent.
        const rows = timeline.merge(visible, true).rows;
        const publish = () => {
          setMessages(rows);
          setLoading(false);
        };
        if (!pagePublished && !messagesRef.current.length && rows.length > RECENT_FULL_ROWS) {
          startTransition(publish);
        } else {
          publish();
        }
        pagePublished = true;
      };
      try {
        const active = () => loadingInitialPage && !cancelled;
        // Membership is confirmed. The cache can paint first, but a late
        // snapshot must not delay or overwrite a successful live page.
        const showCached = cachedPromise.then(cached => {
          if (!active() || !isMessageContextCurrent(context) || !cached.length) return;
          const visible = filterVisibleMessages(cached, fresh);
          if (!visible.length) return;
          publishPage(visible);
        }).catch(() => undefined);

        // The timeline owns the loading boundary. Slower metadata is still
        // wanted after it paints, until this bootstrap is retired or superseded.
        setDismissedImportantIds(getDismissedImportantIds(fresh.family_id, fresh.member_id));
        const initial: ChatReadOptions = { mode: "initial", stillWanted: () => !cancelled };
        // A missing roster blocks private recipients and assistant assignment.
        // Offer a retry for that list. Notices and cards retry on the next poll.
        void refreshMemberList(fresh, {
          ...initial,
          onFailure: () => setRefreshState(state => state === "idle" ? "partial" : state),
        }).catch(() => undefined);
        void refreshImportantNotifications(fresh, initial).catch(() => undefined);
        void refreshAssistantCards(fresh, initial).catch(() => undefined);
        const loadLivePage = async () => {
          try {
            const redirected = firstPage && await firstPage;
            if (cancelled || !isMessageContextCurrent(context)) throw new Error("message_operation_cancelled");
            const sync = redirected ?? await syncMessages(fresh, {
              forceFullRefresh: !hasCompletedTabFullSync(fresh, context),
            });
            if (!sync.messages.length) await showCached;
            return sync;
          } catch (error) {
            await showCached;
            throw error;
          }
        };
        const syncResult = await withTimeout(loadLivePage(), CHAT_DATA_TIMEOUT_MS, "chat_bootstrap_timeout");
        if (cancelled || !isMessageContextCurrent(context)) return;
        const catchUpFrom = syncResult.redirectCursor ??
          (!messageSubscribedRef.current ? syncResult.fullCursor : undefined);
        if (catchUpFrom) {
          redirectCursor.current = catchUpFrom;
          catchUpRedirect(fresh);
        }
        if (syncResult.status === "failed" && !pagePublished && !syncResult.messages.length) {
          setLoadError({ kind: "key", key: "chatLoadFailed" });
          return;
        }
        if (syncResult.messages.length > 0) {
          const visible = filterVisibleMessages(syncResult.messages, fresh);
          // A cold-start notification may also belong to the first full page.
          if (syncResult.status === "synced") {
            setHistoryBreaks(previous => {
              if (!previous.size) return previous;
              const next = new Set(previous);
              // The merged cache can also contain the isolated target itself.
              for (const row of visible.slice(-INITIAL_CACHED_MESSAGE_LIMIT)) next.delete(row.id);
              return next;
            });
          }
          publishPage(visible);
        }
        setLoadError(null);
      } catch (err) {
        if (!cancelled && isMessageContextCurrent(context)) {
          if (!pagePublished && messagesRef.current.length === 0) {
            setLoadError({ kind: "error", error: err });
          }
        }
      } finally {
        loadingInitialPage = false;
        if (!pagePublished && !cancelled && isMessageContextCurrent(context)) setLoading(false);
      }
    }
    // A loading boundary can mount and immediately retire a tree. Let the
    // cleanup run before starting an identity check whose result we'd discard.
    queueMicrotask(() => { if (!cancelled) void run(); });
    return () => {
      cancelled = true;
      reconnect.abort();
      redirectCursor.current = undefined;
      manualRefreshRef.current = null;
    };
  }, [retryNonce, router, setLoadError, refreshMemberList, refreshImportantNotifications, refreshAssistantCards, timeline, catchUpRedirect]);

  // Realtime subscription for lightweight message events.
  useEffect(() => {
    if (!session || !realtimeConnected || !realtime) return;
    const sb = realtime.getMemberRealtime();
    let active = true;

    const messageEventsChannel = sb
      .channel(`message_events:${session.family_id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_realtime_events",
          filter: `recipient_member_id=eq.${session.member_id}`,
        },
        (payload) => {
          if (!active) return;
          const event = payload.new as MessageRealtimeEvent;
          if (event.family_id !== session.family_id) return;
          scheduleRealtimeBatchFetch(event.message_id);
        },
      )
      .subscribe((status) => {
        if (!active) return;
        messageSubscribedRef.current = status === "SUBSCRIBED";
        if (messageSubscribedRef.current) catchUpRedirect(session);
        if (isRealtimeProblemStatus(status) && inForeground()) {
          syncMessages(session, { onMessages: handleSyncedMessages }).catch(
            () => undefined,
          );
        }
      });

    const importantEventsChannel = sb
      .channel(`important_notification_events:${session.family_id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "important_notification_realtime_events",
          filter: `family_id=eq.${session.family_id}`,
        },
        (payload) => {
          if (!active) return;
          const event = payload.new as ImportantNotificationRealtimeEvent;
          if (event.family_id !== session.family_id) return;
          refreshImportantNotifications(session).catch(() => undefined);
        },
      )
      .subscribe((status) => {
        if (
          active &&
          isRealtimeProblemStatus(status) &&
          inForeground()
        ) {
          refreshImportantNotifications(session).catch(() => undefined);
        }
      });

    const scheduleEventsChannel = sb
      .channel(`schedule-events-chat:${session.member_id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "family_schedule_events",
          filter: `recipient_member_id=eq.${session.member_id}`,
        },
        (payload) => {
          if (!active) return;
          const event = payload.new as ScheduleRealtimeEvent;
          if (event.family_id !== session.family_id) return;
          markScheduleAttention(session);
        },
      )
      .subscribe();

    const membersChannel = sb
      .channel(`members:${session.family_id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "family_members",
          filter: `family_id=eq.${session.family_id}`,
        },
        (payload) => {
          if (!active) return;
          refreshMemberList(session).catch(() => undefined);
          // If my own row got flipped to status='removed', kick myself out.
          const newRow = payload.new as FamilyMember | undefined;
          if (
            payload.eventType === "UPDATE" &&
            newRow &&
            newRow.id === session.member_id &&
            newRow.status === "removed"
          ) {
            clearSession();
            toast.info(t("chatRemoved"));
            router.replace("/");
          }
        },
      )
      .subscribe((status) => {
        if (
          active &&
          isRealtimeProblemStatus(status) &&
          inForeground()
        ) {
          refreshMemberList(session).catch(() => undefined);
        }
      });

    const pendingRealtimeMessageIds = pendingRealtimeMessageIdsRef.current;

    return () => {
      active = false;
      messageSubscribedRef.current = false;
      sb.removeChannel(messageEventsChannel);
      sb.removeChannel(importantEventsChannel);
      sb.removeChannel(scheduleEventsChannel);
      sb.removeChannel(membersChannel);
      if (realtimeBatchTimerRef.current) {
        window.clearTimeout(realtimeBatchTimerRef.current);
        realtimeBatchTimerRef.current = null;
      }
      realtimeBatchRef.current?.abort();
      realtimeBatchRef.current = null;
      pendingRealtimeMessageIds.clear();
    };
  }, [
    catchUpRedirect,
    handleSyncedMessages,
    markScheduleAttention,
    refreshAssistantCards,
    refreshImportantNotifications,
    refreshMemberList,
    realtime,
    realtimeConnected,
    router,
    scheduleRealtimeBatchFetch,
    session,
    t,
    toast,
  ]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    releaseHistoryAnchor();
    cancelBottomScroll();
    const request = bottomScrollRequestRef.current;

    const primaryBehavior: ScrollBehavior =
      behavior === "smooth" && (isIOSRef.current || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
        ? "auto" : behavior;

    let lastTop = 0;
    const scroll = (mode: ScrollBehavior = "auto", follow = false) => {
      if (request !== bottomScrollRequestRef.current) return;
      if (follow && !isNearBottomRef.current) return;
      const scroller = scrollRef.current;
      if (!scroller) return;
      // The scroll position changes before the browser delivers its event.
      // Respect a move into history even if this timer wins that race.
      // Content growing below the reader does not move scrollTop upwards.
      if (follow && lastTop - scroller.scrollTop >= NEAR_BOTTOM_PX) return;
      scroller.scrollTo({
        top: scroller.scrollHeight,
        behavior: mode,
      });
      lastTop = scroller.scrollTop;
    };

    const position = () => {
      if (request !== bottomScrollRequestRef.current) return;
      scroll(primaryBehavior);
      requestAnimationFrame(() => scroll("auto", true));
      [180, 520].forEach((delay) => {
        const id = window.setTimeout(() => scroll("auto", true), delay);
        bottomScrollTimeoutsRef.current.push(id);
      });
    };

    // The first animation frame runs before layout. Wait for the thread's
    // actual size, still before paint, so scrollHeight doesn't force layout.
    const thread = messagesContentRef.current;
    if (!didInitialScrollRef.current && thread && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        observer.disconnect();
        if (firstLayoutRef.current !== observer) return;
        firstLayoutRef.current = null;
        position();
      });
      firstLayoutRef.current = observer;
      observer.observe(thread);
    } else {
      requestAnimationFrame(position);
    }
  }, [cancelBottomScroll]);

  function jumpToLatest() {
    suppressBottomScrollUntilRef.current = 0;
    preserveScrollRef.current = null;
    scrollToBottom("auto");
    scrollRef.current?.focus({ preventScroll: true });
  }

  // Track how close the user is to the newest message. All auto-scroll
  // decisions below consult this so reading history is never interrupted.
  useEffect(() => {
    if (loading) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const measure = () => {
      const distanceFromBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      const near = distanceFromBottom < NEAR_BOTTOM_PX;
      isNearBottomRef.current = near;
      setAwayFromLatest(!near);
      if (near) setFirstNewId(null);
    };
    // The initial position defaults to the bottom. Measure only after a
    // scroll (including navigation to a notification or a search result).
    const handleScroll = () => {
      measure();
      if (isNearBottomRef.current) return;
      // Reading history supersedes every frame/timer from an earlier send.
      cancelBottomScroll();
    };
    scroller.addEventListener("scroll", handleScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", handleScroll);
  }, [loading, cancelBottomScroll]);

  // Auto scroll to bottom on new messages — but only when the user is already
  // near the bottom (or on first render / own sends). Yanking the view down
  // while they read old messages was the "jumps back to recent chat" bug.
  useLayoutEffect(() => {
    if (loading || messages.length === 0) return;
    const preserve = preserveScrollRef.current;
    if (preserve) {
      preserveScrollRef.current = null;
      const scroller = scrollRef.current;
      if (scroller && scroller.contains(preserve.row)) {
        scroller.scrollTop += preserve.row.getBoundingClientRect().top - preserve.top;
      }
      didInitialScrollRef.current = true;
      return;
    }
    const forceScroll =
      !didInitialScrollRef.current || forceImmediateBottomScrollRef.current;
    if (
      !forceScroll &&
      (!isNearBottomRef.current ||
        Date.now() < suppressBottomScrollUntilRef.current)
    ) {
      didInitialScrollRef.current = true;
      return;
    }
    scrollToBottom(forceScroll || isIOSRef.current ? "auto" : "smooth");
    forceImmediateBottomScrollRef.current = false;
    didInitialScrollRef.current = true;
  }, [loading, messages.length, scrollToBottom]);

  // Let the log scroll behind the controls. The same inset keeps the first
  // row and scrollIntoView targets clear of the actual header and notices.
  useLayoutEffect(() => {
    const head = chatHeadRef.current;
    const scroller = scrollRef.current;
    if (!head || !scroller || typeof ResizeObserver === "undefined") return;
    // Use the browser's first layout result. Reading the header in the mount
    // effect would synchronously lay out the entire newly inserted thread.
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? head.getBoundingClientRect().height;
      scroller.style.setProperty("--chat-head-height", height + "px");
    });
    observer.observe(head);
    return () => observer.disconnect();
  }, [loading, loadError, session?.member_id]);

  // A late row and a history page may prepend in separate renders. A single
  // scroll-height delta can only cover the first. Keep the highlighted row
  // visible during those renders, until the reader takes over.
  useLayoutEffect(() => {
    if (!highlightedMessageId || historyAnchorRef.current !== highlightedMessageId) return;
    const row = messageRefs.current.get(highlightedMessageId);
    const viewport = scrollRef.current;
    if (!row || !viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const top = chatHeadRef.current?.getBoundingClientRect().bottom ?? bounds.top;
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= top || rect.top >= bounds.bottom ||
        (rect.height <= bounds.bottom - top && (rect.top < top || rect.bottom > bounds.bottom))) {
      row.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [highlightedMessageId, messages.length, loadingOlderMessages]);

  useEffect(() => {
    if (loading || !assistantReplyPending) return;
    scrollToBottom(isIOSRef.current ? "auto" : "smooth");
  }, [assistantReplyPending, loading, scrollToBottom]);

  useEffect(() => {
    if (loading || messages.length === 0) return;
    const content = messagesContentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;

    let frame = 0;
    const observer = new ResizeObserver(() => {
      // Content grows when images/audio bubbles finish loading — only follow
      // it when the user is already at the bottom.
      const shouldStickToBottom = isNearBottomRef.current;
      const request = bottomScrollRequestRef.current;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (Date.now() < suppressBottomScrollUntilRef.current) return;
        if (!shouldStickToBottom || !isNearBottomRef.current ||
          request !== bottomScrollRequestRef.current) return;
        scrollToBottom("auto");
      });
    });

    observer.observe(content);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [loading, messages.length, scrollToBottom]);

  useEffect(() => {
    if (loading || typeof ResizeObserver === "undefined") return;
    const scroller = scrollRef.current;
    if (!scroller) return;

    let frame = 0;
    const observer = new ResizeObserver(() => {
      // Scroller resizes when the keyboard opens/closes — keep the newest
      // message in view only if the user was already reading it.
      const shouldStickToBottom = isNearBottomRef.current;
      const request = bottomScrollRequestRef.current;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (Date.now() < suppressBottomScrollUntilRef.current) return;
        if (shouldStickToBottom && isNearBottomRef.current &&
          request === bottomScrollRequestRef.current) scrollToBottom("auto");
      });
    });

    observer.observe(scroller);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [loading, scrollToBottom]);

  // Recover notification targets when identity is ready, even with no cache.
  useEffect(() => {
    if (!session) return;
    let active = true;
    let lastTarget: string | null = null;
    let pendingTarget: string | null = null;
    const recoverTarget = () => {
      if (!inForeground()) return;
      const param = new URLSearchParams(window.location.search).get("mid");
      const mid = isUuid(param) ? param : null;
      if (mid !== lastTarget) setNotificationTarget(mid ? { id: mid } : null);
      lastTarget = mid;
      if (!mid || pendingTarget === mid) return;
      pendingTarget = mid;
      void fetchPushMessageNow(mid).then((fetched) => {
        if (!active || fetched || mid !== lastTarget || !inForeground()) return;
        void syncMessages(session, { onMessages: handleSyncedMessages }).catch(() => undefined);
      }).catch(() => undefined).finally(() => {
        if (pendingTarget === mid) pendingTarget = null;
      });
    };
    recoverTarget();
    document.addEventListener("visibilitychange", recoverTarget);
    window.addEventListener("focus", recoverTarget);
    window.addEventListener("online", recoverTarget);
    window.addEventListener("pageshow", recoverTarget);
    window.addEventListener("popstate", recoverTarget);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", recoverTarget);
      window.removeEventListener("focus", recoverTarget);
      window.removeEventListener("online", recoverTarget);
      window.removeEventListener("pageshow", recoverTarget);
      window.removeEventListener("popstate", recoverTarget);
    };
  }, [fetchPushMessageNow, handleSyncedMessages, retryNonce, session]);

  // Do not consume a target while its message is hidden by the loading screen.
  useEffect(() => {
    if (loading || loadError || !notificationTarget || !session) return;
    const context = captureMessageCacheContext(session);
    const frame = window.requestAnimationFrame(() => {
      const row = messageRefs.current.get(notificationTarget.id);
      if (!row || !isMessageContextCurrent(context)) return;
      scrollToMessage(notificationTarget.id);
      if (notificationTarget.focus) row.focus({ preventScroll: true });
      setNotificationTarget(current => current === notificationTarget ? null : current);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loadError, loading, messages, notificationTarget, scrollToMessage, session]);

  const memberMap = useMemo(() => {
    const m = new Map<string, FamilyMember>();
    members.forEach((mem) => m.set(mem.id, mem));
    return m;
  }, [members]);

  const whisperTarget = useMemo(() => {
    if (!whisperTargetId) return null;
    const target = memberMap.get(whisperTargetId) ?? null;
    if (!target || target.status !== "active" || target.id === session?.member_id) {
      return null;
    }
    return target;
  }, [memberMap, session?.member_id, whisperTargetId]);

  const whisperUnavailable = whisperTargetId !== null && !whisperTarget;

  // The members link can pre-address one request. The chat itself has one URL
  // and one layout. Never restore a recipient when the session refreshes.
  useEffect(() => {
    removeKeeperParamFromUrl();
  }, []);

  function exitWhisperMode() {
    // A mixed deep link must not switch to the assistant when a whisper ends.
    removeKeeperParamFromUrl();
    setWhisperTargetId(null);
    removeWhisperParamFromUrl();
  }

  function enterWhisperMode(memberId: string) {
    if (!session) return;
    const target = members.find(
      (member) =>
        member.id === memberId &&
        member.status === "active" &&
        member.id !== session.member_id,
    );
    if (!target) {
      toast.info(t("whisperTargetUnavailable"));
      return;
    }

    setWhisperTargetId(target.id);
    setKeeperMode(false);
    setKeeperDraftText(null);
    removeKeeperParamFromUrl();
    setWhisperParamInUrl(target.id);
  }

  function enterKeeperMode(initialText = "") {
    if (whisperTargetId !== null) return;
    setKeeperMode(true);
    if (initialText.trim()) {
      setKeeperDraftText(initialText.trim());
    }
  }

  function exitKeeperMode() {
    setKeeperMode(false);
    setKeeperDraftText(null);
    removeKeeperParamFromUrl();
  }

  const importantByMessageId = useMemo(() => {
    const m = new Map<string, ImportantNotification>();
    if (!session) return m;
    importantNotifications.forEach((notification) => {
      const message = notification.message;
      if (notification.removed_at || notification.family_id !== session.family_id) return;
      if (message && (message.id !== notification.message_id || message.recipient_member_id ||
          !isMessageVisibleToSession(message, session))) return;
      m.set(notification.message_id, notification);
    });
    // Notification snapshots refresh separately from chat. A local recall or
    // newer history row must take precedence over an older public preview.
    if (m.size) {
      for (const row of messages) {
        const notice = m.get(row.id);
        if (!notice) continue;
        if (row.recipient_member_id || !isMessageVisibleToSession(row, session)) {
          m.delete(row.id);
        } else if (row.deleted_at && !notice.message?.deleted_at) {
          m.set(row.id, { ...notice, message: redactRecalledMessage(row) });
        }
      }
    }
    return m;
  }, [importantNotifications, messages, session]);

  const visibleImportantNotifications = useMemo(
    () => Array.from(importantByMessageId.values()).filter(row => !dismissedImportantIds.has(row.id)),
    [dismissedImportantIds, importantByMessageId],
  );

  const selectedActionMessage = messageActionMenu
    ? messages.find((m) => m.id === messageActionMenu.messageId) ?? null
    : null;
  const privateReplyId = selectedActionMessage?.sender_member_id === session?.member_id
    ? selectedActionMessage?.recipient_member_id
    : selectedActionMessage?.sender_member_id;
  const replyMember = privateReplyId ? memberMap.get(privateReplyId) : null;
  const selectedActionNotification = selectedActionMessage
    ? importantByMessageId.get(selectedActionMessage.id) ?? null
    : null;
  const selectedActionCopyText = selectedActionMessage
    ? getCopyableMessageText(selectedActionMessage)
    : null;
  const messageActionMenuId = messageActionMenu?.messageId ?? null;
  useLayoutEffect(() => {
    messageActionMenuStateRef.current = messageActionMenu;
  }, [messageActionMenu]);

  const closeMessageActionMenu = useCallback(() => {
    setMessageActionMenu(null);
    const returnTarget = messageActionMenuReturnFocusRef.current;
    messageActionMenuReturnFocusRef.current = null;
    if (!returnTarget || !returnTarget.isConnected) return;
    window.setTimeout(() => {
      try {
        returnTarget.focus({ preventScroll: true });
      } catch {
        returnTarget.focus();
      }
    }, 0);
  }, []);

  const repositionMessageActionMenu = useCallback(() => {
    const current = messageActionMenuStateRef.current;
    if (!current) return;
    const placement = getMessageActionMenuPlacement({
      anchorX: current.anchorX,
      anchorY: current.anchorY,
      menuElement: messageActionMenuPanelRef.current,
      composerElement: chatComposerRef.current,
    });
    setMessageActionMenu((prev) => {
      if (!prev || prev.messageId !== current.messageId) return prev;
      if (
        prev.x === placement.x &&
        prev.y === placement.y &&
        prev.maxHeight === placement.maxHeight
      ) {
        return prev;
      }
      return { ...prev, ...placement };
    });
  }, []);

  useLayoutEffect(() => {
    if (!messageActionMenuId || !selectedActionMessage) return;
    repositionMessageActionMenu();
    const focusFrame = window.requestAnimationFrame(() => {
      messageActionMenuPanelRef.current?.focus({ preventScroll: true });
      repositionMessageActionMenu();
    });
    // The menu gets its final height when the action chunk mounts.
    const observer = new ResizeObserver(repositionMessageActionMenu);
    if (messageActionMenuPanelRef.current) observer.observe(messageActionMenuPanelRef.current);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(focusFrame);
    };
  }, [
    messageActionMenuId,
    repositionMessageActionMenu,
    selectedActionMessage,
  ]);

  useEffect(() => {
    if (!messageActionMenuId) return;
    const visualViewport = window.visualViewport;
    let frame = 0;

    const queueReposition = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        repositionMessageActionMenu();
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMessageActionMenu();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key)) return;
      const items = Array.from(messageActionMenuPanelRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)',
      ) ?? []);
      if (!items.length) return;
      event.preventDefault();
      const current = items.findIndex((item) => item === document.activeElement);
      const back = event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : current < 0 ? (back ? items.length - 1 : 0)
        : (current + (back ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    };

    visualViewport?.addEventListener("resize", queueReposition);
    visualViewport?.addEventListener("scroll", queueReposition);
    window.addEventListener("resize", queueReposition);
    window.addEventListener("orientationchange", queueReposition);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      visualViewport?.removeEventListener("resize", queueReposition);
      visualViewport?.removeEventListener("scroll", queueReposition);
      window.removeEventListener("resize", queueReposition);
      window.removeEventListener("orientationchange", queueReposition);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    closeMessageActionMenu,
    messageActionMenuId,
    repositionMessageActionMenu,
  ]);

  useEffect(() => {
    if (messageActionMenuId && !selectedActionMessage) {
      setMessageActionMenu(null);
    }
  }, [messageActionMenuId, selectedActionMessage]);

  const assistantCardsByMessageId = useMemo(() => {
    const map = new Map<string, AssistantActionCard>();
    assistantCards.forEach((card) => {
      if (card.card_message_id) map.set(card.card_message_id, card);
    });
    return map;
  }, [assistantCards]);
  const selectedActionCard = selectedActionMessage
    ? assistantCardsByMessageId.get(selectedActionMessage.id) ?? null
    : null;
  const canDeleteSelectedActionCard =
    !!selectedActionCard &&
    !selectedActionMessage?.deleted_at &&
    selectedActionCard.created_by_member_id === session?.member_id;

  function pushOptimistic(
    partial: Pick<Message, "id" | "message_type"> & Partial<Message>,
    context: MessageCacheContext,
  ) {
    if (!session || !isMessageContextCurrent(context)) return;
    forceImmediateBottomScrollRef.current = true;
    const now = new Date().toISOString();
    const optimistic: Message = {
      id: partial.id,
      family_id: session.family_id,
      family_seq: partial.family_seq ?? null,
      sender_member_id: session.member_id,
      recipient_member_id: partial.recipient_member_id ?? null,
      message_type: partial.message_type,
      content: partial.content ?? null,
      image_url: partial.image_url ?? null,
      audio_url: partial.audio_url ?? null,
      audio_duration_ms: partial.audio_duration_ms ?? null,
      latitude: partial.latitude ?? null,
      longitude: partial.longitude ?? null,
      address: partial.address ?? null,
      map_url: partial.map_url ?? null,
      effect_id: partial.effect_id ?? null,
      effect_caption: partial.effect_caption ?? null,
      system_event_type: null,
      system_event_payload: null,
      deleted_at: null,
      deleted_by_member_id: null,
      updated_at: now,
      created_at: now,
    };
    setMessages(timeline.appendIfMissing(optimistic));
    cacheMessage(session, optimistic, context);
    scrollToBottom("auto");
  }

  async function handleDeleteMessage(messageId: string) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    const ok = await dialog.confirm({
      title: t("importantRecallMessage"),
      message: t("chatDeleteConfirm"),
    });
    if (!ok || !isMessageContextCurrent(context)) return;
    try {
      await deleteMessage(session, messageId);
      if (!isMessageContextCurrent(context)) return;
      const updatedAt = new Date().toISOString();
      const current = messages.find((m) => m.id === messageId);
      const patched: Message | null = current
        ? redactRecalledMessage({
            ...current,
            deleted_at: updatedAt,
            deleted_by_member_id: session.member_id,
            updated_at: updatedAt,
          })
        : null;
      if (patched) {
        setMessages(timeline.update(messageId, () => patched));
        cacheMessage(session, patched, context);
      }
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
    }
  }

  async function handleCopyMessage(message: Message) {
    const text = getCopyableMessageText(message);
    if (!text) return;
    closeMessageActionMenu();
    try {
      await copyTextToClipboard(text);
      toast.success(t("messageCopied"));
    } catch {
      toast.error(t("messageCopyFailed"));
    }
  }

  const canOpenMessageActions = useCallback((message: Message) => {
    if (message.upload_status) return message.upload_status === "failed";
    return !message.deleted_at || importantByMessageId.has(message.id);
  }, [importantByMessageId]);

  function handleMessageKey(event: React.KeyboardEvent<HTMLDivElement>) {
    // One keyboard entry for the history. Leave links, audio and other controls alone.
    const target = event.target;
    if (!(target instanceof HTMLElement) || event.altKey || event.ctrlKey || event.metaKey) return;
    const fromLog = target === event.currentTarget;
    if (!fromLog && !target.dataset.messageId) return;
    const { key } = event;
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(key)) {
      cancelBottomScroll();
    }
    const open = key === "Enter" || key === "ContextMenu" || (event.shiftKey && key === "F10");
    if (!open && key !== "ArrowUp" && key !== "ArrowDown") return;
    const step = key === "ArrowDown" ? 1 : -1;
    let index = fromLog
      ? step > 0 ? 0 : messages.length - 1
      : messages.findIndex((message) => message.id === target.dataset.messageId);
    if (!fromLog && !open) index += step;

    while (messages[index] && !canOpenMessageActions(messages[index])) {
      if (open && !fromLog) return;
      index += step;
    }
    const message = messages[index];
    const row = message && messageRefs.current.get(message.id);
    if (!row) return;
    event.preventDefault();
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    if (open) {
      const rect = row.getBoundingClientRect();
      openMessageActions(message, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    }
  }

  function openMessageActions(
    message: Message,
    point: { x: number; y: number },
  ) {
    if (!session || !canOpenMessageActions(message)) return;
    const activeElement = document.activeElement;
    messageActionMenuReturnFocusRef.current =
      activeElement instanceof HTMLElement ? activeElement : null;
    const placement = getMessageActionMenuPlacement({
      anchorX: point.x,
      anchorY: point.y,
      composerElement: chatComposerRef.current,
    });
    setMessageActionMenu({
      messageId: message.id,
      anchorX: point.x,
      anchorY: point.y,
      ...placement,
    });
  }

  async function handleSetMessageImageBackground(message: Message) {
    if (!session || !message.image_url || message.deleted_at) return;
    const context = captureMessageCacheContext(session);
    setMessageActionMenu(null);
    const ok = await dialog.confirm({
      title: t("previewSetBackground"),
      message: t(message.recipient_member_id ? "privateWallpaperNote" : "previewSetBackgroundConfirm"),
    });
    if (!ok || !isMessageContextCurrent(context)) return;
    const current = messagesRef.current.find((row) => row.id === message.id);
    if (!current || current.deleted_at || current.image_url !== message.image_url ||
        !isMessageVisibleToSession(current, session)) return;
    if (!setChatBackground(session.family_id, message.image_url, message.id, session.member_id)) {
      toast.error(t("wallpaperFailed"));
      return;
    }
    toast.success(t("previewBackgroundSet"));
  }

  async function handleDownloadAudio(message: Message) {
    if (!session || !message.audio_url) return;
    setMessageActionMenu(null);
    if (audioDownloadingRef.current) return;
    audioDownloadingRef.current = true;
    toast.info(t("chatDownloadPreparing"));
    const context = captureMessageCacheContext(session);
    try {
      const { resolveMediaUrl } = await import("@/lib/mediaClient");
      if (!isMessageContextCurrent(context)) return;
      const url = await resolveMediaUrl(session, message.audio_url, {
        messageId: message.id,
      });
      if (!isMessageContextCurrent(context)) return;
      if (!url) throw new Error("media_sign_failed");
      const res = await fetch(url);
      if (!res.ok) throw new Error("media_sign_failed");
      const blob = await res.blob();
      if (!isMessageContextCurrent(context)) return;
      const ext = fileExtFromRef(message.audio_url, "webm");
      const stamp = new Date(message.created_at)
        .toISOString()
        .replace(/[:T]/g, "-")
        .slice(0, 19);
      triggerBlobDownload(blob, `voice-${stamp}.${ext}`);
      toast.success(t("chatDownloadDone"));
    } catch (err) {
      toast.error(humanizeError(err, language) || t("chatDownloadFailed"));
    } finally {
      audioDownloadingRef.current = false;
    }
  }

  async function handleAddMessageToAlbum(message: Message) {
    if (!session || !message.image_url) return;
    setMessageActionMenu(null);
    const context = captureMessageCacheContext(session);
    try {
      const { addAlbumItem } = await import("@/lib/albumService");
      if (!isMessageContextCurrent(context)) return;
      await addAlbumItem(session, message.image_url, message.id);
      if (isMessageContextCurrent(context)) toast.success(t("albumAdded"));
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
    }
  }

  function clearLocalNoticeDismissal(notificationId: string) {
    if (!session) return;
    const saved = getDismissedImportantIds(session.family_id, session.member_id);
    if (saved.delete(notificationId)) {
      saveDismissedImportantIds(session.family_id, session.member_id, saved);
    }
    setDismissedImportantIds((prev) => {
      if (!prev.has(notificationId)) return prev;
      const next = new Set(prev);
      next.delete(notificationId);
      return next;
    });
  }

  async function handleAddImportant(messageId: string) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    setMessageActionMenu(null);
    try {
      const notificationId = await addImportantNotification(session, messageId);
      if (!isMessageContextCurrent(context)) return;
      clearLocalNoticeDismissal(notificationId);
      await refreshImportantNotifications(session);
    } catch (err) {
      toast.error(
        t("importantSetFailed", {
          message: humanizeError(err, language),
        }),
      );
    }
  }

  async function handleRemoveImportant(notificationId: string) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    setMessageActionMenu(null);
    const confirmed = await dialog.confirm({
      title: t("importantRemove"),
      message: t("importantRemoveForFamily"),
      confirmLabel: t("importantRemove"),
    });
    if (!confirmed || !isMessageContextCurrent(context)) return;
    try {
      await removeImportantNotification(session, notificationId);
      if (!isMessageContextCurrent(context)) return;
      await refreshImportantNotifications(session);
      if (!isMessageContextCurrent(context)) return;
      clearLocalNoticeDismissal(notificationId);
    } catch (err) {
      toast.error(
        t("importantRemoveFailed", {
          message: humanizeError(err, language),
        }),
      );
    }
  }

  async function createScheduleChangeAssistantCard(
    sourceMessageId: string | null,
    lookup: ScheduleLookupIntent,
  ) {
    if (!session) return false;
    const context = captureMessageCacheContext(session);
    const { searchScheduleItems } = await import("@/lib/scheduleService");
    if (!isMessageContextCurrent(context)) return false;
    const matches = await searchScheduleItems(session, {
      rangeStart: new Date(lookup.rangeStart),
      rangeEnd: new Date(lookup.rangeEnd),
      query: lookup.query,
      limit: 5,
    });
    if (!isMessageContextCurrent(context)) return false;
    const activeMatches = matches.filter((item) => item.status === "active");
    if (activeMatches.length === 0) {
      toast.info(t("assistantScheduleMatchMissing"));
      return false;
    }
    if (activeMatches.length > 1) {
      toast.info(t("assistantScheduleMatchMultiple"));
      return false;
    }

    const item = activeMatches[0];
    const input = buildScheduleChangeCardInput(item, lookup, language, t);
    const result = await createAssistantActionCard(session, {
      ...input,
      source_message_id: sourceMessageId,
    });
    await refreshAssistantCards(session).catch(() => undefined);
    if (result.message_id) {
      const fetched = await fetchRealtimeMessage(result.message_id).catch(() => false);
      if (!fetched) {
        await syncMessages(session, { onMessages: handleSyncedMessages }).catch(
          () => undefined,
        );
      }
    }
    return true;
  }

  function handleOpenAssistantSchedule(card: AssistantActionCard) {
    const scheduleItemId = assistantScheduleItemId(card);
    if (!scheduleItemId || !mayLeaveChat()) return;
    router.push(`/schedule?item=${encodeURIComponent(scheduleItemId)}`);
  }

  async function handleAssistantTaskAction(
    card: AssistantActionCard,
    action: "complete" | "snooze",
  ) {
    if (!session || !card.result_schedule_item_id) return;
    const context = captureMessageCacheContext(session);
    setAssistantSubmittingCardId(card.id);
    try {
      const { setScheduleItemStatus, getScheduleReminderStatus, snoozeScheduleReminder } =
        await import("@/lib/scheduleService");
      if (!isMessageContextCurrent(context)) return;
      if (action === "complete") {
        await setScheduleItemStatus(session, card.result_schedule_item_id, "done");
        toast.success(t("assistantTaskCompleted"));
      } else {
        const status = await getScheduleReminderStatus(
          session,
          card.result_schedule_item_id,
        );
        const delivery = status.current_member_delivery;
        if (!isMessageContextCurrent(context)) return;
        if (!delivery) throw new Error("schedule_reminder_not_found");
        await snoozeScheduleReminder(session, delivery.id, 10);
        toast.success(t("assistantTaskSnoozed"));
      }
    } catch (err) {
      toast.error(
        t("assistantTaskActionFailed", {
          message: humanizeError(err, language),
        }),
      );
    } finally {
      setAssistantSubmittingCardId(null);
    }
  }

  async function handleConfirmAssistantCard(card: AssistantActionCard) {
    if (!session) return;
    setAssistantSubmittingCardId(card.id);
    try {
      const result = await confirmAssistantActionCard(session, card.id);
      const scheduleNotificationHandled = notifyAssistantScheduleConfirmed(
        session,
        card,
        result.schedule_item_id,
      );
      await refreshAssistantCards(session).catch(() => undefined);
      if (result.message_id) {
        await fetchRealtimeMessage(result.message_id).catch(() => false);
      }
      const notificationHandled = await scheduleNotificationHandled;
      if (result.result_message_id) {
        await fetchRealtimeMessage(result.result_message_id).catch(() => false);
        if (!notificationHandled) {
          requestMessagePush(session, result.result_message_id);
        }
      }
      if (card.card_type === "important") {
        await refreshImportantNotifications(session).catch(() => undefined);
      }
      toast.success(t("assistantConfirmed"));
    } catch (err) {
      toast.error(
        t("assistantConfirmFailed", {
          message: humanizeError(err, language),
        }),
      );
    } finally {
      setAssistantSubmittingCardId(null);
    }
  }

  async function handleCancelAssistantCard(card: AssistantActionCard) {
    if (!session) return;
    setAssistantSubmittingCardId(card.id);
    try {
      const result = await cancelAssistantActionCard(session, card.id);
      await refreshAssistantCards(session).catch(() => undefined);
      if (result.message_id) {
        await fetchRealtimeMessage(result.message_id).catch(() => false);
      }
      toast.success(t("assistantCancelled"));
    } catch (err) {
      toast.error(
        t("assistantCancelFailed", {
          message: humanizeError(err, language),
        }),
      );
    } finally {
      setAssistantSubmittingCardId(null);
    }
  }

  async function handleDeleteAssistantCard(card: AssistantActionCard) {
    if (!session) return;
    setMessageActionMenu(null);
    const ok = await dialog.confirm({
      title: t("assistantDelete"),
      message: t("assistantDeleteConfirm"),
      danger: true,
    });
    if (!ok) return;
    setAssistantSubmittingCardId(card.id);
    try {
      const result = await deleteAssistantActionCard(session, card.id);
      await refreshAssistantCards(session).catch(() => undefined);
      for (const messageId of [result.message_id, result.result_message_id]) {
        if (messageId) {
          await fetchRealtimeMessage(messageId).catch(() => false);
        }
      }
      toast.success(t("assistantDeleted"));
    } catch (err) {
      toast.error(humanizeError(err, language));
    } finally {
      setAssistantSubmittingCardId(null);
    }
  }

  async function handleSubmitAssistantCardEdit(
    card: AssistantActionCard,
    edit: AssistantCardEdit,
  ): Promise<boolean> {
    if (!session) return false;
    setAssistantSubmittingCardId(card.id);
    try {
      const result = await updateAssistantActionCard(
        session,
        card.id,
        edit.title,
        edit.startsAtIso,
      );
      await refreshAssistantCards(session).catch(() => undefined);
      if (result.message_id) {
        await fetchRealtimeMessage(result.message_id).catch(() => false);
      }
      toast.success(t("assistantEditSaved"));
      return true;
    } catch (err) {
      toast.error(humanizeError(err, language));
      return false;
    } finally {
      setAssistantSubmittingCardId(null);
    }
  }

  function handleMessagesTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    pullStartRef.current = null;
    if (e.touches.length !== 1 || e.currentTarget.scrollTop > SCROLL_TOP_TOLERANCE_PX ||
        manualRefreshRef.current || messageActionMenu) return;
    const touch = e.touches[0];
    pullStartRef.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  }

  function handleMessagesTouchEnd(e: React.TouchEvent<HTMLDivElement>) {
    const start = pullStartRef.current;
    pullStartRef.current = null;
    if (!start || messageActionMenu || e.touches.length || e.changedTouches.length !== 1 ||
        e.currentTarget.scrollTop > SCROLL_TOP_TOLERANCE_PX) return;
    const end = e.changedTouches[0];
    if (end.identifier !== start.id) return;
    const down = end.clientY - start.y;
    if (down > REFRESH_PULL_DISTANCE_PX && down > Math.abs(end.clientX - start.x)) void refreshChatData();
  }

  function handleMessagesScroll() {
    const scroller = scrollRef.current;
    if (scroller && scroller.scrollTop > SCROLL_TOP_TOLERANCE_PX) pullStartRef.current = null;
    if (!scroller || scroller.scrollTop > 32) return;
    void loadOlderMessages();
  }

  function handleSelectImportant(notification: ImportantNotification) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    const original = notification.message;
    const inHistory = messages.some(m => m.id === notification.message_id);
    if (!original && !inHistory) {
      toast.info(t("importantDeletedMessage"));
      return;
    }
    const next = dismissImportantNotification(
      session.family_id,
      session.member_id,
      notification.id,
      dismissedImportantIds,
    );
    setDismissedImportantIds(next);

    if (original && !inHistory) {
      noteSingleMessage(original);
      cacheMessage(session, original, context);
      setMessages(timeline.merge([original]).rows);
    }
    setNotificationTarget({ id: notification.message_id, focus: true });
  }

  async function runAssistantReplyAfterPause(
    sourceMessageId: string,
    work: () => Promise<void>,
  ) {
    setAssistantReplyPending({
      sourceMessageId,
      startedAt: Date.now(),
    });
    try {
      await delay(ASSISTANT_REPLY_DELAY_MS);
      await work();
    } finally {
      setAssistantReplyPending((prev) =>
        prev?.sourceMessageId === sourceMessageId ? null : prev,
      );
    }
  }

  async function createAssistantDraftBatch(
    drafts: CreateAssistantActionCardInput[],
    sourceMessageId: string | null,
  ) {
    if (!session) throw new Error("unauthorized");
    await createAssistantActionCards(
      session,
      drafts.map((draft) => ({
        ...draft,
        source_message_id: sourceMessageId,
      })),
    );
    await refreshAssistantCards(session).catch(() => undefined);
    await syncMessages(session, { onMessages: handleSyncedMessages }).catch(
      () => undefined,
    );
  }

  function activeAudience(recipientId: string | null) {
    return recipientId === null || membersRef.current.some((member) =>
      member.id === recipientId && member.id !== session?.member_id && member.status === "active");
  }

  async function handleSendText(draft: ChatTextDraft, draftUnchanged: () => boolean): Promise<boolean> {
    if (!session || whisperUnavailable || !activeAudience(whisperTargetId)) return false;
    if ((draft.to === "whisper" ? draft.memberId : null) !== whisperTargetId ||
        (keeperMode && draft.to !== "assistant")) return false;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return false;

    // With no roster the parser falls back to the sender even when another
    // family member was named. Keep the draft and let the user retry.
    if (draft.to === "assistant" && !membersRef.current.length) {
      toast.info(t(refreshState === "partial" ? "chatRefreshPartial" : "commonLoading"));
      return false;
    }

    setSending(true);
    try {
      if (draft.to === "assistant") {
        if (!draft.text) {
          toast.info(t("assistantNeedTimeExample"));
          return false;
        }

        // Resolve "this message" against what the sender saw at submit time.
        const parseContext = {
          members: membersRef.current,
          currentMemberId: session.member_id,
          latestVisibleMessage: latestOrdinaryVisibleMessage(messagesRef.current),
          now: new Date(),
        };
        const { parseAssistantIntents, isAssistantCreateDraft } = await import("@/lib/assistantIntentParser");
        if (!isMessageContextCurrent(context)) return false;
        const assistantDrafts = parseAssistantIntents(draft.text, parseContext);
        const assistantDraft = assistantDrafts[0];
        const pendingKey = `assistant-${Date.now()}`;
        if (assistantDraft?.reason === "schedule_lookup") {
          let created = false;
          await runAssistantReplyAfterPause(pendingKey, async () => {
            try {
              created = await createScheduleChangeAssistantCard(null, assistantDraft.scheduleLookup);
            } catch (assistantErr) {
              created = false;
              toast.error(
                t("assistantCreateFailed", {
                  message: humanizeError(assistantErr, language),
                }),
              );
            }
          });
          return created;
        } else if (assistantDraft?.reason === "missing_time") {
          toast.info(t("assistantNeedTimeExample"));
          return false;
        } else if (assistantDraft?.reason === "missing_target") {
          toast.info(t("assistantNeedTarget"));
          return false;
        } else if (isAssistantCreateDraft(assistantDraft)) {
          let created = true;
          // A message can name several dates ("13，17号…") → one card each.
          const createDrafts = assistantDrafts
            .filter(isAssistantCreateDraft)
            .filter((draft) => !draft.reason);
          const drafts = createDrafts.length > 0 ? createDrafts : [assistantDraft];
          await runAssistantReplyAfterPause(pendingKey, async () => {
            try {
              await createAssistantDraftBatch(drafts, null);
            } catch (assistantErr) {
              created = false;
              toast.error(
                t("assistantCreateFailed", {
                  message: humanizeError(assistantErr, language),
                }),
              );
            }
          });
          // A late card must not change the audience under the user's next sentence.
          if (created && keeperMode && draftUnchanged()) exitKeeperMode();
          return created;
        } else {
          toast.info(t("assistantNeedTimeExample"));
          return false;
        }
      }

      const { content, effect: eff } = transformForSending(draft.text);
      const id = await sendMessage(session, {
        type: "text",
        content,
        effect_id: eff?.id ?? null,
        effect_caption: eff?.caption ?? null,
        recipient_member_id: whisperTargetId,
      });
      requestMessagePush(session, id);
      if (!isMessageContextCurrent(context)) return true;
      pushOptimistic({
        id,
        message_type: "text",
        content,
        effect_id: eff?.id ?? null,
        effect_caption: eff?.caption ?? null,
        recipient_member_id: whisperTargetId,
      }, context);
      tryTriggerEffect(id, eff);
      return true;
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
      return false;
    } finally {
      if (isMessageContextCurrent(context)) setSending(false);
    }
  }

  async function handleCreateKeeperRequest(input: CreateKeeperRequestInput) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    setKeeperSubmitting(true);
    try {
      const { createKeeperRequest } = await import("@/lib/keeperService");
      if (!isMessageContextCurrent(context)) return;
      const result = await createKeeperRequest(session, input);
      if (!isMessageContextCurrent(context)) return;
      setKeeperDraftText(null);
      setKeeperMode(false);
      removeKeeperParamFromUrl();
      toast.success(t("keeperCreated"));
      const fetched = await fetchRealtimeMessage(result.message_id).catch(() => false);
      if (!fetched && isMessageContextCurrent(context)) {
        await syncMessages(session, { onMessages: handleSyncedMessages }).catch(
          () => undefined,
        );
      }
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language) || t("keeperCreateFailed"));
    } finally {
      if (isMessageContextCurrent(context)) setKeeperSubmitting(false);
    }
  }

  function pushPendingImageMessage(args: {
    id: string;
    previewUrl: string;
    recipientId: string | null;
  }) {
    if (!session) return;
    forceImmediateBottomScrollRef.current = true;
    const now = new Date().toISOString();
    // Kept in memory only — never persisted to the message cache, since the
    // temp id and blob: preview URL are meaningless outside this session.
    const optimistic: Message = {
      id: args.id,
      family_id: session.family_id,
      family_seq: null,
      sender_member_id: session.member_id,
      recipient_member_id: args.recipientId,
      message_type: "image",
      content: t("chatImageMessage"),
      image_url: null,
      audio_url: null,
      audio_duration_ms: null,
      latitude: null,
      longitude: null,
      address: null,
      map_url: null,
      effect_id: null,
      effect_caption: null,
      system_event_type: null,
      system_event_payload: null,
      deleted_at: null,
      deleted_by_member_id: null,
      updated_at: now,
      created_at: now,
      local_preview_url: args.previewUrl,
      upload_status: "uploading",
      upload_progress: 0,
    };
    setMessages(timeline.appendIfMissing(optimistic));
    scrollToBottom("auto");
  }

  async function uploadPendingImage(
    tempId: string,
    file: File,
    recipientId: string | null,
  ) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    if (imageUploadsRef.current.has(tempId)) return;
    const controller = new AbortController();
    imageUploadsRef.current.set(tempId, controller);
    setMessages(timeline.update(tempId, m => ({ ...m, upload_status: "uploading", upload_progress: 0 })));
    try {
      let lastPercent = -1;
      const { url, blob } = await uploadChatImage(session, file, (fraction) => {
        if (controller.signal.aborted || !isMessageContextCurrent(context)) return;
        const percent = Math.floor(fraction * 100);
        if (percent === lastPercent) return;
        lastPercent = percent;
        setMessages(timeline.update(tempId, m => ({ ...m, upload_progress: fraction })));
      }, controller.signal);
      if (controller.signal.aborted || !isMessageContextCurrent(context)) return;
      // Seed the local cache with the exact uploaded bytes so the real bubble
      // renders instantly (no re-download, no flash) once we swap the id.
      await import("@/lib/imageCache").then(({ cacheImageBlob }) => {
        if (isMessageContextCurrent(context)) return cacheImageBlob(session, url, blob);
      }).catch(() => undefined);
      if (controller.signal.aborted || !isMessageContextCurrent(context)) return;
      // Uploading is asynchronous. Keep the original audience and require it
      // still to be active at the point when the message would be committed.
      if (!activeAudience(recipientId)) throw new Error("recipient_unavailable");
      const id = await sendMessage(session, {
        type: "image",
        image_url: url,
        content: t("chatImageMessage"),
        recipient_member_id: recipientId,
      });
      requestMessagePush(session, id);
      if (controller.signal.aborted || !isMessageContextCurrent(context)) return;
      pendingImageFilesRef.current.delete(tempId);
      const now = new Date().toISOString();
      const realMessage: Message = {
        id,
        family_id: session.family_id,
        family_seq: null,
        sender_member_id: session.member_id,
        recipient_member_id: recipientId,
        message_type: "image",
        content: t("chatImageMessage"),
        image_url: url,
        audio_url: null,
        audio_duration_ms: null,
        latitude: null,
        longitude: null,
        address: null,
        map_url: null,
        effect_id: null,
        effect_caption: null,
        system_event_type: null,
        system_event_payload: null,
        deleted_at: null,
        deleted_by_member_id: null,
        updated_at: now,
        created_at: now,
      };
      timeline.remove(tempId);
      setMessages(timeline.appendIfMissing(realMessage));
      cacheMessage(session, realMessage, context);
    } catch (err) {
      if (controller.signal.aborted || !isMessageContextCurrent(context)) return;
      setMessages(timeline.update(tempId, m => ({ ...m, upload_status: "failed" })));
      toast.error(activeAudience(recipientId) ? humanizeError(err, language) : t("whisperTargetUnavailable"));
    } finally {
      if (imageUploadsRef.current.get(tempId) === controller) {
        imageUploadsRef.current.delete(tempId);
      }
    }
  }

  async function handlePickImage(file: File) {
    if (!session || whisperUnavailable || !activeAudience(whisperTargetId)) return;
    const tempId = `pending-image-${crypto.randomUUID()}`;
    const previewUrl = URL.createObjectURL(file);
    const recipientId = whisperTargetId;
    pendingImageFilesRef.current.set(tempId, file);
    previewObjectUrlsRef.current.set(tempId, previewUrl);
    pushPendingImageMessage({ id: tempId, previewUrl, recipientId });
    await uploadPendingImage(tempId, file, recipientId);
  }

  async function discardFailedImage(message: Message) {
    closeMessageActionMenu();
    const confirmed = await dialog.confirm({
      title: t("chatCancelUpload"), message: t("chatAbandonUpload"),
      confirmLabel: t("chatCancelUpload"), cancelLabel: t("commonCancel"), danger: true,
    });
    if (!confirmed || imageUploadsRef.current.has(message.id) ||
        !messagesRef.current.some((m) => m.id === message.id && m.upload_status === "failed")) return;
    pendingImageFilesRef.current.delete(message.id);
    setMessages(timeline.remove(message.id));
  }

  async function handleRetryImageUpload(message: Message) {
    if (!session) return;
    if (message.recipient_member_id && memberMap.get(message.recipient_member_id)?.status !== "active") {
      toast.info(t("whisperTargetUnavailable"));
      return;
    }
    const file = pendingImageFilesRef.current.get(message.id);
    if (!file) return;
    await uploadPendingImage(
      message.id,
      file,
      message.recipient_member_id ?? null,
    );
  }

  async function handleSendAudio(result: RecordingResult) {
    if (!session || whisperUnavailable || !activeAudience(whisperTargetId)) throw new Error("recipient_unavailable");
    if (audioUploadRef.current) throw new Error("upload_in_progress");
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    if (result.blob.size > 2 * 1024 * 1024) {
      throw new Error("audio_too_large");
    }
    setSending(true);
    const controller = new AbortController();
    audioUploadRef.current = controller;
    try {
      const url = await uploadChatAudio(
        session,
        result.blob,
        result.mimeType,
        controller.signal,
      );
      if (!isMessageContextCurrent(context)) return;
      if (controller.signal.aborted) throw new Error("upload_cancelled");
      if (!activeAudience(whisperTargetId)) throw new Error("recipient_unavailable");
      const id = await sendMessage(session, {
        type: "audio",
        audio_url: url,
        audio_duration_ms: result.durationMs,
        content: t("chatAudioMessage"),
        recipient_member_id: whisperTargetId,
      });
      requestMessagePush(session, id);
      if (!isMessageContextCurrent(context)) return;
      pushOptimistic({
        id,
        message_type: "audio",
        audio_url: url,
        audio_duration_ms: result.durationMs,
        content: t("chatAudioMessage"),
        recipient_member_id: whisperTargetId,
      }, context);
    } finally {
      if (audioUploadRef.current === controller) {
        audioUploadRef.current = null;
        if (isMessageContextCurrent(context)) setSending(false);
      }
    }
  }

  async function handleSendLocation() {
    if (!session || whisperUnavailable) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    setSending(true);
    try {
      const fix = await getCurrentLocation();
      if (!sessionRef.current || !isMessageContextCurrent(context)) return;
      if (!activeAudience(whisperTargetId)) {
        toast.info(t("whisperTargetUnavailable"));
        return;
      }
      const mapUrl = createGoogleMapUrl(fix.latitude, fix.longitude);
      const id = await sendMessage(session, {
        type: "location",
        content: t("chatLocationMessage"),
        latitude: fix.latitude,
        longitude: fix.longitude,
        map_url: mapUrl,
        recipient_member_id: whisperTargetId,
      });
      requestMessagePush(session, id);
      if (!isMessageContextCurrent(context)) return;
      pushOptimistic({
        id,
        message_type: "location",
        content: t("chatLocationMessage"),
        latitude: fix.latitude,
        longitude: fix.longitude,
        map_url: mapUrl,
        recipient_member_id: whisperTargetId,
      }, context);
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language) || t("chatLocationError"));
    } finally {
      if (isMessageContextCurrent(context)) setSending(false);
    }
  }

  useEffect(() => {
    const warnPendingPhoto = (event: BeforeUnloadEvent) => {
      if (!pendingImageFilesRef.current.size) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warnPendingPhoto);
    return () => window.removeEventListener("beforeunload", warnPendingPhoto);
  }, []);

  function mayLeaveChat() {
    const warnings = [
      pendingImageFilesRef.current.size ? t("chatLeaveMedia") : "",
      composerRef.current?.hasUnsent() ? t("chatLeaveDraft") : "",
    ].filter(Boolean);
    return !warnings.length || window.confirm(warnings.join("\n"));
  }

  function guardChatNavigation(event: React.MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target === "_blank" || link.origin !== window.location.origin) return;
    if (!mayLeaveChat()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  const currentMember = session ? memberMap.get(session.member_id) ?? null : null;
  const backgroundRow = useMemo(() => {
    if (!chatBackgroundSource) return undefined;
    return messages.find((row) => chatBackgroundSource.messageId
      ? row.id === chatBackgroundSource.messageId
      : row.image_url === chatBackgroundSource.mediaRef);
  }, [chatBackgroundSource, messages]);
  const [legacyAccess, setLegacyAccess] = useState<{
    source: NonNullable<typeof chatBackgroundSource>;
    family: string;
    member: string;
  } | null>(null);
  useEffect(() => {
    if (!session || !chatBackgroundSource?.legacy || backgroundRow || !chatBackgroundSource.messageId) return;
    let cancelled = false;
    const context = captureMessageCacheContext(session);
    void getMessageById(session, chatBackgroundSource.messageId).then((row) => {
      if (cancelled || !isMessageContextCurrent(context)) return;
      if (row && row.message_type === "image" && !row.deleted_at &&
          row.image_url === chatBackgroundSource.mediaRef && isMessageVisibleToSession(row, session)) {
        setLegacyAccess({ source: chatBackgroundSource, family: session.family_id, member: session.member_id });
      }
    }).catch(() => { /* Leave unconfirmed legacy images hidden. */ });
    return () => { cancelled = true; };
  }, [session, chatBackgroundSource, backgroundRow]);
  const backgroundAllowed = !!session && !!chatBackgroundSource && (backgroundRow
    ? !backgroundRow.deleted_at && backgroundRow.message_type === "image" &&
      backgroundRow.image_url === chatBackgroundSource.mediaRef && isMessageVisibleToSession(backgroundRow, session)
    : !chatBackgroundSource.legacy || (legacyAccess?.source === chatBackgroundSource &&
        legacyAccess.family === session.family_id && legacyAccess.member === session.member_id));

  const messageActionsRef = useRef<ChatMessageActions>({});
  useLayoutEffect(() => {
    messageActionsRef.current = {
      onConfirmAssistantCard: handleConfirmAssistantCard,
      onCancelAssistantCard: handleCancelAssistantCard,
      onSubmitAssistantCardEdit: handleSubmitAssistantCardEdit,
      onOpenAssistantSchedule: handleOpenAssistantSchedule,
      onCompleteAssistantTask: (card) => handleAssistantTaskAction(card, "complete"),
      onSnoozeAssistantTask: (card) => handleAssistantTaskAction(card, "snooze"),
      onRequestActions: openMessageActions,
      onReplayEffect: handleReplayEffect,
      onRetryUpload: handleRetryImageUpload,
    };
  });

  const rowActions = useChatMessageActions(messageActionsRef);
  const newestBreak = useMemo(() => {
    if (!historyBreaks.size) return;
    for (let i = messages.length - 2; i >= 0; i--) {
      if (historyBreaks.has(messages[i].id)) return messages[i];
    }
  }, [messages, historyBreaks]);
  const highlight = useRowSelection(highlightedMessageId);
  const submitting = useRowSelection(assistantSubmittingCardId);
  const renderMessageRow = useCallback((rows: Message[], index: number, fullFrom: number) => {
    if (!session) return null;
    const m = rows[index];
    // Once paging begins the reader may be far from the most recent rows.
    // Keep those rows expanded until the observer confirms they are outside.
    const recentMode = rows.length > INITIAL_CACHED_MESSAGE_LIMIT ? "observe" : "full";
    const isMine = m.sender_member_id === session.member_id;
    const canOpenActions = canOpenMessageActions(m);
    const previous = rows[index - 1];
    const row = (
      <ChatMessageRow
        key={m.id}
        compactMode={index < fullFrom ? "defer" : recentMode}
        messageNodes={messageRefs}
        actions={rowActions}
        canOpenActions={canOpenActions}
        previous={previous && !historyBreaks.has(previous.id) ? previous : undefined}
        session={session}
        message={m}
        sender={
          m.sender_member_id
            ? memberMap.get(m.sender_member_id) ?? null
            : null
        }
        recipient={
          m.recipient_member_id
            ? memberMap.get(m.recipient_member_id) ?? null
            : null
        }
        isMine={isMine}
        highlight={highlight}
        assistantCard={assistantCardsByMessageId.get(m.id) ?? null}
        submitting={submitting}
        currentMemberId={session.member_id}
      />
    );
    if (!historyBreaks.has(m.id) || index + 1 === rows.length) return row;
    return [row, <HistoryGap key={"gap-" + m.id} after={m.id} onFill={fillHistoryBreak} />];
  }, [session, memberMap, rowActions, canOpenMessageActions, highlight,
    assistantCardsByMessageId, submitting, historyBreaks, fillHistoryBreak]);

  if (!isSupabaseConfigured()) {
    return (
      <div className="flex flex-1 flex-col px-5 py-8">
        <EnvWarning />
      </div>
    );
  }

  if (loading) {
    return <ChatLoadingState />;
  }

  if (loadError) {
    return (
      <ChatLoadErrorState
        message={loadError}
        onRetry={() => {
          // Retire the previous poller before starting another validation.
          setSession(null);
          resetTimeline();
          setMessages([]);
          setRetryNonce((value) => value + 1);
        }}
        onBackHome={() => {
          clearSession();
          router.replace("/");
        }}
      />
    );
  }

  if (!session) {
    return null;
  }

  const assistantActive = keeperMode && whisperTargetId === null;
  const refreshing = refreshState === "refreshing";
  const refreshError = offline && refreshState !== "idle" ? t("chatRefreshOffline")
    : refreshState === "locked" ? t("chatRefreshLocked")
    : refreshState === "partial" ? t("chatRefreshPartial")
    : refreshState === "failed" ? t("chatRefreshFailed")
    : null;

  return (
    <div
      className="chat-scene chat-paper-bg flex overflow-hidden flex-col"
      onClickCapture={guardChatNavigation}
      style={{ height: "var(--chat-viewport-height, 100dvh)" }}
    >
      {effectShow ? (
        <EffectOverlay
          key={effectShow.key}
          effect={effectShow.effect}
          onDone={handleEffectDone}
        />
      ) : null}
      {messageActionMenu && selectedActionMessage ? (
        <>
          <button
            type="button"
            aria-label={t("commonCancel")}
            className="chat-action-dismiss-layer"
            onClick={closeMessageActionMenu}
          />
          <div
            ref={messageActionMenuPanelRef}
            role="menu"
            aria-label={t("inputMoreActions")}
            tabIndex={-1}
            className="chat-action-menu"
            style={{
              left: messageActionMenu.x,
              top: messageActionMenu.y,
              maxHeight: messageActionMenu.maxHeight,
            }}
          >
            <ChatActionMenuItems
              selectedActionMessage={selectedActionMessage}
              session={session}
              memberMap={memberMap}
              replyMember={replyMember}
              selectedActionCard={selectedActionCard}
              selectedActionNotification={selectedActionNotification}
              selectedActionCopyText={selectedActionCopyText}
              dismissedImportantIds={dismissedImportantIds}
              canDeleteSelectedActionCard={canDeleteSelectedActionCard}
              sending={sending}
              closeMessageActionMenu={closeMessageActionMenu}
              handleDeleteAssistantCard={handleDeleteAssistantCard}
              handleRetryImageUpload={handleRetryImageUpload}
              discardFailedImage={discardFailedImage}
              handleCopyMessage={handleCopyMessage}
              handleSetMessageImageBackground={handleSetMessageImageBackground}
              handleAddMessageToAlbum={handleAddMessageToAlbum}
              handleDownloadAudio={handleDownloadAudio}
              clearLocalNoticeDismissal={clearLocalNoticeDismissal}
              handleRemoveImportant={handleRemoveImportant}
              handleAddImportant={handleAddImportant}
              onReply={(id) => {
                setMessageActionMenu(null);
                setFinding(false);
                composerRef.current?.replyPrivately(id);
              }}
              onRecall={(id) => {
                setMessageActionMenu(null);
                void handleDeleteMessage(id);
              }}
            />
          </div>
        </>
      ) : null}
      {keeperDraftText !== null ? (
        <KeeperRequestSheet
          open
          initialText={keeperDraftText}
          members={members}
          currentMemberId={session.member_id}
          submitting={keeperSubmitting}
          onCancel={() => setKeeperDraftText(null)}
          onSubmit={handleCreateKeeperRequest}
        />
      ) : null}
      <div ref={chatHeadRef} className="chat-head-layer relative z-20 shrink-0">
        <header
          className={finding ? "chat-topbar chat-paper-bg" : "chat-topbar"}
          data-searching={finding}
        >
          {finding ? (
            <ChatSearch messages={messages} members={memberMap} onJump={scrollToMessage}
              onLoadOlder={newestBreak ? () => fillHistoryBreak(newestBreak.id) : loadOlderMessages}
              loading={loadingOlderMessages || !!fillingAfter} atStart={historyEnded && !newestBreak}
              onClose={() => {
                setFinding(false);
                requestAnimationFrame(() => findButtonRef.current?.focus({ preventScroll: true }));
              }} />
          ) : (
            <button type="button" ref={familyButtonRef} className="chat-family-trigger native-press"
              aria-label={t("chatFamilyMenu") + " · " + session.family_name}
              aria-haspopup="dialog" title={session.family_name}
              onClick={() => setFamilyMenuOpen(true)}>
              <Bars2Icon className="h-6 w-6" aria-hidden />
            </button>
          )}
          {whisperTargetId === null ? (
            <XiaoyaGreeting onSpeak={() => composerRef.current?.addressAssistant()} />
          ) : !finding && (
            <div className="flex min-w-0 flex-col items-center justify-self-center rounded-2xl bg-violet-50 px-2 py-1 text-violet-800">
              <LockClosedIcon className="h-7 w-7" aria-hidden />
              <span className="max-w-full truncate text-xs font-semibold">{t("inputWhisper")}</span>
            </div>
          )}
          {!finding && (
            <div className="chat-header-actions">
              {visibleImportantNotifications.length > 0 && (
                <ImportantNoticeBar
                  session={session}
                  notifications={visibleImportantNotifications}
                  members={memberMap}
                  onSelect={handleSelectImportant}
                  onRemove={(notification) => handleRemoveImportant(notification.id)}
                />
              )}
              <button type="button" ref={findButtonRef} className="chat-search-trigger native-press"
                aria-label={t("chatFind")} title={t("chatFind")} onClick={() => setFinding(true)}>
                <MagnifyingGlassIcon className="h-5 w-5" aria-hidden />
                <span>{t("chatSearchShort")}</span>
              </button>
            </div>
          )}
        </header>

        <div role="status" aria-atomic="true" className="chat-refresh-status">
          {(refreshing || refreshState === "success") && (
            <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-brand-950 shadow-sm ring-1 ring-stone-200/70">
              {refreshing
                ? <ArrowPathIcon className="h-5 w-5 shrink-0 motion-safe:animate-spin" aria-hidden />
                : <CheckCircleIcon className="h-5 w-5 shrink-0 text-brand-700" aria-hidden />}
              {t(refreshing ? "chatRefreshing" : "chatRefreshSuccess")}
            </span>
          )}
        </div>
        {refreshError ? (
          <div className="flex items-center gap-1 bg-rose-50 pl-4 pr-1 text-sm leading-5 text-rose-800">
            <span role="alert" className="min-w-0 flex-1 break-words py-1">{refreshError}</span>
            <button type="button" disabled={offline} className="min-h-11 min-w-11 shrink-0 px-2 font-semibold underline disabled:no-underline disabled:opacity-60" onClick={() => {
              familyButtonRef.current?.focus({ preventScroll: true });
              void refreshChatData();
            }}>
              {t("chatRetry")}
            </button>
            <button type="button" aria-label={t("toastDismiss", { message: refreshError })}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center" onClick={() => {
                familyButtonRef.current?.focus({ preventScroll: true });
                setRefreshState("idle");
              }}>
              <XMarkIcon className="h-5 w-5" aria-hidden />
            </button>
          </div>
        ) : offline ? (
          <div role="status" className="bg-amber-50 px-4 py-1.5 text-sm text-amber-900">
            {t("chatOfflineNote")}
          </div>
        ) : null}
      </div>
      {familyMenuOpen && <dialog ref={familyMenuRef} aria-labelledby="chat-family-name" className="chat-family-menu"
        onClose={() => setFamilyMenuOpen(false)}
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        <div className="p-3">
          <div className="flex items-center gap-2 border-b border-stone-100 pb-2 pl-2">
            <MemberAvatarCircle session={session} avatarRef={currentMember?.avatar_url ?? null}
              name={currentMember?.nickname ?? "?"} ariaHidden
              className="h-10 w-10 shrink-0 rounded-full bg-brand-50 text-base font-semibold text-brand-950" />
            <div className="min-w-0 flex-1">
              <h1 id="chat-family-name" className="font-bold text-ink [overflow-wrap:anywhere]">{session.family_name}</h1>
              <p className="flex flex-wrap gap-x-2 text-sm text-slate-600">
                <span className="truncate">{currentMember?.nickname ?? session.nickname}</span>
                {members.length > 0 && <span>{t("membersCount", { count: members.filter(m => m.status === "active").length })}</span>}
              </p>
            </div>
            <button type="button" className="btn-icon inline-flex shrink-0 items-center justify-center rounded-full" aria-label={t("commonCancel")}
              onClick={() => familyMenuRef.current?.close()}>
              <XMarkIcon className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <Link className="chat-family-action native-press" href="/settings"
            onClick={() => familyMenuRef.current?.close()}>
            <Cog6ToothIcon className="h-5 w-5 shrink-0" aria-hidden />
            <span>{t("settingsTitle")}</span>
            {session.is_admin && <span className="ml-auto text-sm text-brand-700">{t("membersInvite")}</span>}
          </Link>
          <button type="button" className="chat-family-action native-press" disabled={refreshing} aria-busy={refreshing} onClick={() => {
            familyMenuRef.current?.close();
            void refreshChatData();
          }}>
            <ArrowPathIcon className={refreshing ? "h-5 w-5 motion-safe:animate-spin" : "h-5 w-5"} aria-hidden />
            {t(refreshing ? "chatRefreshing" : "meRefresh")}
          </button>
        </div>
      </dialog>}

      <div
        ref={scrollRef}
        data-chat-scroll
        onScroll={handleMessagesScroll}
        onPointerDownCapture={releaseHistoryAnchor}
        onWheelCapture={handleHistoryGesture}
        onTouchMoveCapture={handleHistoryGesture}
        onKeyDownCapture={releaseHistoryAnchor}
        onTouchStart={handleMessagesTouchStart}
        onTouchEnd={handleMessagesTouchEnd}
        onTouchCancel={() => { pullStartRef.current = null; }}
        className="native-scroll chat-paper-bg peer/history min-h-0 flex-1 overflow-y-auto bg-cover bg-center bg-no-repeat focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
        role="log"
        tabIndex={0}
        aria-describedby="chat-keyboard-help"
        onKeyDown={handleMessageKey}
        aria-label={`${session.family_name} ${t("chatFamily")}`}
        aria-live="polite"
        aria-relevant="additions"
      >
        <div
          ref={messagesContentRef}
          className={
            messages.length === 0 && !assistantReplyPending
              ? "flex min-h-full flex-col justify-center pb-4"
              : "chat-thread space-y-3"
          }
        >
          {loadingOlderMessages ? (
            <OlderMessagesLoadingIndicator />
          ) : null}
          {messages.length === 0 && !assistantReplyPending ? (
            <ChatEmptyState />
          ) : (
            <FillingAfter.Provider value={fillingAfter}>
              <ChatThreadRows messages={messages} recentRows={RECENT_FULL_ROWS}
                unchangedPrefix={timeline.unchangedPrefix} renderRow={renderMessageRow} />
            </FillingAfter.Provider>
          )}
          {assistantReplyPending ? <AssistantReplyPendingBubble /> : null}
          <div ref={messagesEndRef} aria-hidden className="h-1" />
        </div>
      </div>
      {backgroundAllowed && chatBackgroundSource && (
        <ChatWallpaper target={scrollRef} session={session} source={chatBackgroundSource.mediaRef}
          messageId={chatBackgroundSource.messageId ?? backgroundRow?.id ?? null} />
      )}

      <p
        id="chat-keyboard-help"
        className="pointer-events-none fixed inset-x-4 bottom-24 z-10 mx-auto hidden max-w-sm rounded-xl bg-white p-3 text-center text-sm text-slate-700 shadow-md peer-focus-visible/history:block"
      >
        {t("chatKeyboardHint")}
      </p>

      <div ref={chatComposerRef} data-keyboard={keyboardRaised} className="chat-compose-stack relative z-40 shrink-0">
        {awayFromLatest && !finding && (firstNewId || keyboardRaised) ? (
          <div className="absolute bottom-full right-3 mb-2 flex max-w-[calc(100%-1.5rem)] items-center gap-2">
            {firstNewId && (
              <button type="button" className="native-press min-h-11 min-w-0 rounded-full bg-brand-900 px-3 py-1.5 text-sm font-semibold text-white shadow-sm"
                aria-label={t("chatFirstNew")} onClick={() => {
                  const first = messages.find((row) => row.id === firstNewId);
                  setFirstNewId(null);
                  if (first && !first.deleted_at && messageRefs.current.has(first.id)) {
                    scrollToMessage(first.id);
                    messageRefs.current.get(first.id)?.focus({ preventScroll: true });
                  } else {
                    scrollToBottom("auto");
                  }
                }}>
                {t("chatNewBelow")}
              </button>
            )}
            {keyboardRaised && (
              <button type="button" className="native-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-brand-800 shadow-sm ring-1 ring-stone-200"
                aria-label={t("chatLatest")} title={t("chatLatest")} onClick={jumpToLatest}>
                <ArrowDownIcon className="h-5 w-5" aria-hidden />
              </button>
            )}
          </div>
        ) : null}
        <ChatInput
          replyRef={composerRef}
          key={session.family_id + ":" + session.member_id}
          onExitWhisper={exitWhisperMode}
          sending={sending}
          onSendText={handleSendText}
          onPickImage={handlePickImage}
          onSendLocation={handleSendLocation}
          onSendAudio={handleSendAudio}
          members={members}
          currentMemberId={session.member_id}
          whisperTargetId={whisperTargetId}
          onSelectWhisper={enterWhisperMode}
          keeperMode={assistantActive}
          onOpenKeeper={() => enterKeeperMode()}
          onExitKeeper={exitKeeperMode}
        />
        <nav className="chat-dock" aria-label={t("chatNavigation")}>
          <button type="button" className="native-press" aria-current="page"
            title={t("chatLatest")} aria-label={t(awayFromLatest ? "chatLatest" : "settingsChatLink")}
            onClick={jumpToLatest}>
            {awayFromLatest ? <ArrowDownIcon aria-hidden /> : <ChatBubbleOvalLeftIcon aria-hidden />}
          </button>
          {/* Warm this media destination while the dock is visible. */}
          <Link href="/album" className="native-press" aria-label={t("albumMineTitle")} title={t("albumMineTitle")}>
            <PhotoIcon aria-hidden />
          </Link>
          <Link {...dockLink("/members")} className="native-press" aria-label={t("chatMembers")} title={t("chatMembers")}>
            <UsersIcon aria-hidden />
          </Link>
          <Link {...dockLink("/schedule")} className="native-press relative"
            aria-label={scheduleAttentionDot ? t("scheduleTitle") + " · " + t("chatNewSchedule") : t("scheduleTitle")}
            title={t("scheduleTitle")} onClick={clearScheduleAttention}>
            <CalendarDaysIcon aria-hidden />
            {scheduleAttentionDot && (
              <span aria-hidden className="absolute left-1/2 top-1 ml-1.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white" />
            )}
          </Link>
          <Link {...dockLink("/me")} className="native-press" aria-label={t("meTitle")} title={t("meTitle")}>
            <UserCircleIcon aria-hidden />
          </Link>
        </nav>
      </div>
    </div>
  );
}
