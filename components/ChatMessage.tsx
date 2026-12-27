"use client";


import { LockClosedIcon, MapPinIcon } from "@/components/ui/FamilyIcons";
import Xiaoya from "@/components/ui/Xiaoya";

import dynamic from "next/dynamic";
import Link from "next/link";
import NoteShare from "./notes/NoteShare";
import { useEffect, useRef } from "react";

import type { AssistantCardEdit } from "./AssistantActionCard";
import LinkifiedText from "./LinkifiedText";
import MemberAvatarCircle from "./MemberAvatarCircle";
import { useLanguage } from "@/components/LanguageProvider";
import { formatTime } from "@/lib/format";
import { hasLinkCandidate } from "@/lib/linkify";
import { createGoogleMapUrl } from "@/lib/locationService";
import { safeGoogleMapsUrl } from "@/lib/security";
import {
  getSystemMessageTone,
  localizeSystemMessage,
} from "@/lib/systemMessage";
import type { LocalSession } from "@/lib/authLocal";
import type { TranslationKey } from "@/lib/i18n";
import type { Message } from "@/types/message";
import type { FamilyMember } from "@/types/member";
import type { FamilyRole } from "@/types/family";
import type { AssistantActionCard } from "@/types/assistant";

const AssistantActionCardView = dynamic(() => import("./AssistantActionCard"), {
  ssr: false,
  loading: () => <div className="min-h-20" aria-busy="true" />,
});
const ImageBubble = dynamic(() => import("./ChatImageBubble"), {
  ssr: false,
  loading: () => <div className="h-40 w-48 max-w-full rounded-[20px] bg-slate-200/80" aria-busy="true" />,
});
const ChatVoicePlayer = dynamic(() => import("./ChatVoicePlayer"), {
  ssr: false,
  loading: () => <div className="h-12 w-36 max-w-full rounded-full bg-stone-100" aria-busy="true" />,
});

const ROLE_KEYS: Record<FamilyRole, TranslationKey> = {
  father: "roleFather",
  mother: "roleMother",
  child: "roleChild",
};
const messageBodyWidthClass = "min-w-0 max-w-[82%] sm:max-w-md";
const messageMetaClass =
  "chat-row-meta flex max-w-full items-center gap-1.5 text-xs leading-4 text-slate-600";

// Both offscreen text and interactive bubbles use the same flex layout.
export function messageLineClass(isMine: boolean, continuation: boolean) {
  return `flex min-w-0 max-w-[92%] sm:max-w-[min(100%,34rem)] ${isMine ? "ml-auto" : ""} ${continuation
    ? `items-end gap-1 ${isMine ? "flex-row" : "flex-row-reverse"}`
    : `flex-col ${isMine ? "items-end" : "items-start"}`}`;
}

// The sender link takes one row above a bubble or one column beside it.
export function bylineSpace(continuation: boolean) {
  return continuation ? "min-w-11 shrink-0" : "min-h-11";
}

export const bubbleLayout = "px-4 py-2.5 text-base [overflow-wrap:anywhere]";
export const plainTextLayout = "whitespace-pre-wrap break-words";

export interface ChatMessageProps {
  session: LocalSession;
  message: Message;
  sender: FamilyMember | null;
  recipient?: FamilyMember | null;
  isMine: boolean;
  continuation?: boolean;
  mediaActive?: boolean;
  highlighted?: boolean;
  assistantCard?: AssistantActionCard | null;
  assistantCardSubmitting?: boolean;
  currentMemberId?: string | null;
  onConfirmAssistantCard?: (card: AssistantActionCard) => void;
  onCancelAssistantCard?: (card: AssistantActionCard) => void;
  onSubmitAssistantCardEdit?: (
    card: AssistantActionCard,
    edit: AssistantCardEdit,
  ) => Promise<boolean> | boolean | void;
  onOpenAssistantSchedule?: (card: AssistantActionCard) => void;
  onCompleteAssistantTask?: (card: AssistantActionCard) => void;
  onSnoozeAssistantTask?: (card: AssistantActionCard) => void;
  onRequestActions?: (
    message: Message,
    point: { x: number; y: number },
  ) => void;
  onReplayEffect?: (message: Message) => void;
  onRetryUpload?: (message: Message) => void;
}

export default function ChatMessage({
  session,
  message,
  sender,
  recipient,
  isMine,
  continuation = false,
  mediaActive = true,
  highlighted,
  assistantCard,
  assistantCardSubmitting,
  currentMemberId,
  onConfirmAssistantCard,
  onCancelAssistantCard,
  onSubmitAssistantCardEdit,
  onOpenAssistantSchedule,
  onCompleteAssistantTask,
  onSnoozeAssistantTask,
  onRequestActions,
  onReplayEffect,
  onRetryUpload,
}: ChatMessageProps) {
  const { language, t } = useLanguage();
  const actionHandlers = useLongPress(
    (point) => onRequestActions?.(message, point),
    !!onRequestActions,
  );
  const actionClass = onRequestActions
    ? "cursor-pointer select-none [-webkit-touch-callout:none] [-webkit-user-select:none]"
    : "";
  const roleLabel = sender ? t(ROLE_KEYS[sender.role]) : "";
  const showRole =
    !!sender && sender.nickname.trim().toLowerCase() !== roleLabel.trim().toLowerCase();
  const highlightClass = highlighted
    ? "important-message-highlight"
    : "";
  const isPrivate = !!message.recipient_member_id;
  const whisperRecipientLabel =
    isPrivate && isMine
      ? t("messageWhisperTo", {
          nickname: recipient?.nickname ?? t("commonUnknownMember"),
        })
      : null;

  // A deleted message shows the recall pill regardless of its original type —
  // this must come before the assistant/keeper/system branches so a deleted
  // assistant card collapses to the pill instead of still rendering the card.
  if (message.deleted_at) {
    const label = isMine ? t("messageYouDeleted") : t("messageOtherDeleted");
    return (
      <div className="flex justify-center py-2" {...actionHandlers}>
        <span className={`rounded-xl bg-white/80 px-3 py-1 text-xs text-slate-600 shadow-sm ring-1 ring-white/70 ${highlightClass}`}>
          {label}
        </span>
      </div>
    );
  }

  if (message.message_type === "system" && message.system_event_payload?.note_share === true) {
    return <NoteShare id={message.id} sender={sender?.nickname} />;
  }

  // The timeline already labels day boundaries. Keep the full date available
  // to assistive technology without repeating it in every assistant card.
  const sentAt = new Date(message.created_at);
  const fullTime = formatTime(sentAt, language);
  const time = (
    <time className="chat-row-time min-w-[5ch] shrink-0 whitespace-nowrap text-center text-xs tabular-nums text-slate-600"
      dateTime={message.created_at} dir="ltr" title={fullTime} aria-label={fullTime}>
      {String(sentAt.getHours()).padStart(2, "0")}:{String(sentAt.getMinutes()).padStart(2, "0")}
    </time>
  );

  if (isAssistantSystemMessage(message)) {
    return (
      <div className="flex w-full gap-2 py-1" {...actionHandlers}>
        <Xiaoya className="h-9 w-9 bg-brand-50" pose={assistantCard?.status === "confirmed" ? "smile" : "rest"} />
        <div className={`flex ${messageBodyWidthClass} flex-col items-start gap-1`}>
          <div className={`${messageMetaClass} min-w-0`}>
            <span className="min-w-0 truncate font-medium text-slate-700">
              {t("xiaoyaName")} · {t("assistantName")}
            </span>
            {time}
          </div>
          <div
            className={`max-w-full rounded-[18px] bg-white px-3.5 py-2.5 text-sm text-slate-800 shadow-none ring-1 ring-white/80 ${actionClass} ${highlightClass}`}
          >
            <AssistantActionCardView
              card={assistantCard ?? null}
              canAct={assistantCard?.created_by_member_id === currentMemberId}
              submitting={assistantCardSubmitting}
              currentMemberId={currentMemberId}
              onConfirm={(card) => onConfirmAssistantCard?.(card)}
              onCancel={(card) => onCancelAssistantCard?.(card)}
              onSubmitEdit={onSubmitAssistantCardEdit}
              onOpenSchedule={(card) => onOpenAssistantSchedule?.(card)}
              onCompleteTask={(card) => onCompleteAssistantTask?.(card)}
              onSnoozeTask={(card) => onSnoozeAssistantTask?.(card)}
            />
          </div>
        </div>
      </div>
    );
  }

  if (isKeeperSystemMessage(message)) {
    return (
      <div className="flex w-full justify-start py-1" {...actionHandlers}>
        <div
          className={`flex min-w-0 max-w-[86%] items-start gap-2 rounded-3xl bg-emerald-50/95 px-3 py-2.5 text-sm text-slate-800 shadow-sm ring-1 ring-white/80 sm:max-w-md ${actionClass} ${highlightClass}`}
        >
          <Xiaoya className="h-9 w-9 bg-white" pose="smile" />
          <div className="min-w-0 flex-1">
            <div className={`${messageMetaClass} min-w-0`}>
              <span className="min-w-0 truncate font-semibold text-emerald-700">{t("xiaoyaName")} · {t("keeperName")}</span>
              {time}
            </div>
            <div className="mt-1 whitespace-pre-wrap break-words leading-6">
              {localizeKeeperMessage(message, t)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (message.message_type === "system") {
    const tone = getSystemMessageTone(message);
    const toneClass =
      tone === "joined"
        ? "bg-emerald-50/95 text-emerald-700 shadow-sm ring-1 ring-white/80"
        : tone === "left"
          ? "bg-white/80 text-slate-600 shadow-sm ring-1 ring-white/80"
          : "bg-white/70 text-slate-600 shadow-sm ring-1 ring-white/70";
    return (
      <div className="flex justify-center py-2" {...actionHandlers}>
        <span className={`max-w-full rounded-xl px-3 py-1 text-center text-sm leading-5 [overflow-wrap:anywhere] ${toneClass} ${actionClass} ${highlightClass}`}>
          {localizeSystemMessage(message, t)}
        </span>
      </div>
    );
  }

  const albumLabel = sender ? `${t("albumOpenAria")} · ${sender.nickname}` : "";
  const byline = (
    <>
      {!continuation && (
        <MemberAvatarCircle
          session={session}
          mediaActive={mediaActive}
          avatarRef={sender?.avatar_url ?? null}
          ariaHidden
          name={sender?.nickname ?? "?"}
          className={`h-7 w-7 text-sm font-semibold ${isMine
            ? "bg-brand-100 text-brand-950" : "bg-white text-slate-700 ring-1 ring-stone-200"}`}
        />
      )}
      <span className={continuation ? "sr-only" : `flex min-w-0 items-baseline gap-1 ${isMine ? "flex-row-reverse" : ""}`}>
        <span className="min-w-0 truncate text-sm font-semibold text-ink" dir="auto" title={sender?.nickname}>
          {sender?.nickname ?? t("commonUnknownMember")}
        </span>
        {showRole && <span className="max-w-[5rem] shrink-0 truncate font-medium text-slate-600">{roleLabel}</span>}
      </span>
      {time}
    </>
  );
  const bylineClass = `${messageMetaClass} ${bylineSpace(continuation)} ${continuation
    ? "min-h-11 justify-center"
    : `min-w-0 px-0.5 ${isMine ? "flex-row-reverse" : ""}`}`;
  return (
    <div className={`w-fit ${messageLineClass(isMine, continuation)}`}>
      {sender ? (
        <Link prefetch={false} href={`/album?member=${encodeURIComponent(sender.id)}`} title={albumLabel}
          aria-label={`${albumLabel} · ${fullTime}`}
          className={`${bylineClass} rounded-xl active:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600`}>
          {byline}
        </Link>
      ) : <div className={bylineClass}>{byline}</div>}
      {whisperRecipientLabel && (
        <span className="chat-whisper-label mb-1 max-w-full px-1 text-right text-xs font-semibold leading-5 text-violet-800 [overflow-wrap:anywhere]">
          {whisperRecipientLabel}
        </span>
      )}
      <Bubble
        message={message}
        session={session}
        isMine={isMine}
        mediaActive={mediaActive}
        highlighted={highlighted}
        actionHandlers={actionHandlers}
        actionClass={actionClass}
        isPrivate={isPrivate}
        onReplayEffect={
          message.effect_id && onReplayEffect
            ? () => onReplayEffect(message)
            : undefined
        }
        onRetryUpload={onRetryUpload}
      />
    </div>
  );
}

function useLongPress(
  onLongPress: (point: { x: number; y: number }) => void,
  enabled: boolean,
) {
  const timeoutRef = useRef<number | null>(null);
  const firedRef = useRef(false);
  useEffect(() => () => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
  }, []);

  function clear() {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }

  function start(point: { x: number; y: number }) {
    if (!enabled) return;
    firedRef.current = false;
    clear();
    timeoutRef.current = window.setTimeout(() => {
      firedRef.current = true;
      onLongPress(point);
    }, 500);
  }

  function cancel() {
    clear();
  }

  return {
    onTouchStart: (e: React.TouchEvent) => {
      const touch = e.touches[0];
      if (!touch) return;
      start({ x: touch.clientX, y: touch.clientY });
    },
    onTouchEnd: cancel,
    onTouchMove: cancel,
    onTouchCancel: cancel,
    onMouseDown: (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      start({ x: e.clientX, y: e.clientY });
    },
    onMouseUp: cancel,
    onMouseLeave: cancel,
    onContextMenu: (e: React.MouseEvent) => {
      if (!enabled) return;
      e.preventDefault();
      cancel();
      onLongPress({ x: e.clientX, y: e.clientY });
    },
    // Suppress click events that follow a long-press
    onClickCapture: (e: React.MouseEvent) => {
      if (firedRef.current) {
        e.preventDefault();
        e.stopPropagation();
        firedRef.current = false;
      }
    },
  };
}

export type BubbleProps = {
  message: Message;
  session: LocalSession;
  isMine: boolean;
  mediaActive: boolean;
  isPrivate: boolean;
  highlighted?: boolean;
  actionHandlers: ReturnType<typeof useLongPress>;
  actionClass: string;
  onReplayEffect?: () => void;
  onRetryUpload?: (message: Message) => void;
};

function Bubble(props: BubbleProps) {
  const { message, isMine, isPrivate, highlighted, actionHandlers, actionClass, onReplayEffect } = props;
  const { t } = useLanguage();
  const base = `min-w-0 max-w-full ${bubbleLayout} rounded-[21px] ${isMine ? "rounded-br-sm" : "rounded-bl-sm"} ${
    isPrivate && isMine
      ? "bg-violet-700 text-white"
      : isPrivate
        ? "bg-violet-50 text-slate-800 ring-1 ring-violet-200"
        : isMine
      ? "bg-brand-200 text-brand-950"
      : "bg-white text-ink ring-1 ring-stone-200/70"
  }`;
  const highlightClass = highlighted
    ? "important-message-highlight"
    : "";
  if (message.message_type === "image" && (message.upload_status || message.image_url)) {
    return <ImageBubble {...props} />;
  }
  if (message.message_type === "audio" && message.audio_url) {
    return <VoiceBubble {...props} />;
  }

  if (message.message_type === "location") {
    const detail = message.address || t("messageLocationShared");
    const mapUrl =
      safeGoogleMapsUrl(message.map_url) ??
      (message.latitude != null && message.longitude != null
        ? createGoogleMapUrl(message.latitude, message.longitude)
        : null);

    return (
      <a
        href={mapUrl ?? undefined}
        aria-disabled={!mapUrl}
        target={mapUrl ? "_blank" : undefined}
        rel={mapUrl ? "noreferrer" : undefined}
        onClick={(e) => {
          if (!mapUrl) e.preventDefault();
        }}
        {...actionHandlers}
        className={`${base} flex min-w-40 max-w-full flex-col gap-1 no-underline sm:max-w-56 ${actionClass} ${highlightClass}`}
      >
        {isPrivate ? (
          <WhisperInlineLabel className="mb-0.5 opacity-90" />
        ) : null}
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <MapPinIcon className="h-6 w-6 shrink-0" aria-hidden />
          <span>{t("messageLocationTitle")}</span>
        </span>
        <span
          className={`text-xs leading-5 ${isMine && isPrivate ? "text-white/90" : "text-slate-700"}`}
        >
          {detail}
        </span>
        <span
          className={`text-xs font-medium leading-5 ${isMine && isPrivate ? "text-white" : "text-brand-700"}`}
        >
          {mapUrl ? t("messageOpenMap") : t("chatMediaUnavailable")}
        </span>
      </a>
    );
  }

  const isEffect = !!message.effect_id && !!onReplayEffect;
  const effectClass = isEffect ? "cursor-pointer hover:opacity-90" : "";
  const text = message.content ?? "";
  const linked = hasLinkCandidate(text);

  // Native inline layout handles wrapping without an inner flex item.
  if (!isPrivate && !isEffect && !linked) {
    return (
      <div {...actionHandlers} data-chat-text={isMine ? "mine" : "family"}
        className={`${base} ${plainTextLayout} ${actionClass} ${highlightClass}`}>
        {text}
      </div>
    );
  }

  return (
    <div
      {...actionHandlers}
      onClick={isEffect ? onReplayEffect : undefined}
      title={isEffect ? t("messageReplayEffect") : undefined}
      data-chat-text={isPrivate ? "private" : isMine ? "mine" : "family"}
      className={`${base} flex flex-col gap-1 whitespace-pre-wrap break-words ${actionClass} ${effectClass} ${highlightClass}`}
    >
      {isPrivate ? (
        <WhisperInlineLabel
          className={isMine ? "text-violet-50/90" : "text-violet-700"}
        />
      ) : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {linked ? (
          <LinkifiedText
            text={text}
            linkClassName={isMine && isPrivate
              ? "text-white decoration-white/60 hover:decoration-white"
              : "text-brand-900 decoration-brand-700 hover:decoration-brand-900"}
          />
        ) : text}
      </span>
      {isEffect ? (
        <span aria-hidden className="text-xs opacity-70">
          ✦
        </span>
      ) : null}
    </div>
  );
}

// Keep storage reads, signing, progress and retries off the plain text path.
function VoiceBubble({ message, session, mediaActive, isPrivate, isMine, highlighted, actionClass, actionHandlers }: BubbleProps) {
  return (
    <div
      {...actionHandlers}
      className={`min-w-0 max-w-full ${isPrivate ? "rounded-[20px] bg-violet-50/95 p-1 shadow-sm ring-1 ring-violet-200" : ""} ${actionClass}`}
    >
      {isPrivate ? (
        <WhisperInlineLabel className="mb-1 px-2 pt-1 text-violet-700" />
      ) : null}
      <ChatVoicePlayer message={message} session={session} mediaActive={mediaActive}
        isMine={isMine} highlighted={highlighted} />
    </div>
  );
}

function isKeeperSystemMessage(message: Message): boolean {
  return (
    message.message_type === "system" &&
    (message.system_event_type === "keeper_request_created" ||
      message.system_event_payload?.actor_type === "keeper")
  );
}

function isAssistantSystemMessage(message: Message): boolean {
  const payload = message.system_event_payload ?? {};
  return (
    message.message_type === "system" &&
    (message.system_event_type === "assistant_card_created" ||
      message.system_event_type === "assistant_card_confirmed" ||
      message.system_event_type === "assistant_card_cancelled" ||
      (payload.actor_type === "assistant" && typeof payload.status === "string"))
  );
}

function localizeKeeperMessage(message: Message, t: (key: string, vars?: Record<string, string>) => string): string {
  const payload = message.system_event_payload ?? {};
  if (message.system_event_type === "keeper_request_created") {
    const target = typeof payload.target_kind === "string" ? payload.target_kind : "";
    const nickname =
      typeof payload.assignee_nickname === "string"
        ? payload.assignee_nickname
        : t("commonUnknownMember");
    if (target === "family") return t("keeperReplyFamily");
    if (target === "assignee") return t("keeperReplyAssignee", { nickname });
    return t("keeperReplySelf");
  }
  return message.content || t("keeperReplySelf");
}

function WhisperInlineLabel({ className = "" }: { className?: string }) {
  const { t } = useLanguage();
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${className}`}>
      <WhisperIcon />
      <span>{t("messageWhisperLabel")}</span>
    </span>
  );
}

function WhisperIcon() {
  return (
    <LockClosedIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  );
}
