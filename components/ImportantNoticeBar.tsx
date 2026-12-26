"use client";

import { BellAlertIcon, BellSlashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";

import { useLanguage } from "@/components/LanguageProvider";
import type { LocalSession } from "@/lib/authLocal";
import { formatTime } from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";
import { getImportantNotificationReadState } from "@/lib/importantNotificationService";
import { useResolvedMedia } from "@/lib/mediaClient";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { formatDuration } from "@/lib/formatDuration";
import { localizeSystemMessage } from "@/lib/systemMessage";
import type {
  ImportantNotification,
  ImportantNotificationReadState,
} from "@/types/importantNotification";
import type { FamilyMember } from "@/types/member";
import type { Message } from "@/types/message";

interface Props {
  session: LocalSession;
  notifications: ImportantNotification[];
  members: Map<string, FamilyMember>;
  onSelect: (notification: ImportantNotification) => void;
  onRemove: (notification: ImportantNotification) => void;
  canEnablePush?: boolean;
  enablingPush?: boolean;
  onEnablePush?: () => void;
}

export default function ImportantNoticeBar({
  session,
  notifications,
  members,
  onSelect,
  onRemove,
  canEnablePush = false,
  enablingPush = false,
  onEnablePush,
}: Props) {
  const { language, t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const panel = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState<Set<string>>(() => new Set());
  const wasOfferingPushRef = useRef(false);

  useEffect(() => {
    const offeringPush = expanded && canEnablePush && Boolean(onEnablePush);
    if (wasOfferingPushRef.current && !offeringPush && expanded && panel.current?.open) {
      if (!panel.current.contains(document.activeElement)) {
        closeButtonRef.current?.focus({ preventScroll: true });
      }
    }
    wasOfferingPushRef.current = offeringPush;
  }, [canEnablePush, expanded, onEnablePush]);

  useEffect(() => {
    if (!expanded) return;
    if (!notifications.length) {
      panel.current?.close();
      return;
    }
    const root = list.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    // Fetch receipts and private media only once a row enters this open list.
    const observer = new IntersectionObserver(entries => {
      if (list.current !== root || !panel.current?.open) return;
      const ids: string[] = [];
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const id = entry.target.getAttribute("data-notice-id");
        if (id) ids.push(id);
      }
      if (ids.length) setSeen(previous => new Set([...previous, ...ids]));
    }, { root });
    for (const row of root.children) observer.observe(row);
    return () => observer.disconnect();
  }, [expanded, notifications]);

  const count = notifications.length;
  if (!count && !expanded) return null;
  const label = t("importantTitle") + " " + t("importantCount", { count });

  return (
    <>
      <button
        type="button"
        className="chat-notice-trigger native-press"
        aria-haspopup="dialog"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={`${t("importantExpand")} ${label}`}
        title={label}
        onClick={() => {
          panel.current?.showModal();
          setExpanded(true);
        }}
      >
        <BellAlertIcon className="h-5 w-5" aria-hidden />
        <span>{t("importantShort")}</span>
        <span className="chat-notice-count" aria-hidden>{count > 99 ? "99+" : count}</span>
      </button>

      <dialog
        ref={panel}
        id={panelId}
        aria-labelledby={panelId + "-title"}
        className="chat-notice-panel"
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        onClose={() => {
          setSeen(new Set());
          setExpanded(false);
        }}
      >
        <div className="flex items-center gap-2 border-b border-stone-100 py-1 pl-4 pr-2">
          <BellAlertIcon className="h-5 w-5 shrink-0 text-amber-700" aria-hidden />
          <h2 id={panelId + "-title"} className="min-w-0 flex-1 text-base font-semibold text-ink [overflow-wrap:anywhere]">
            {label}
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label={t("importantCollapse") + " " + t("importantTitle")}
            className="tool-icon-button native-press !bg-transparent"
            onClick={() => panel.current?.close()}
          >
            <XMarkIcon className="tool-icon" aria-hidden />
          </button>
        </div>
        {canEnablePush && onEnablePush && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-brand-50/60 px-4 py-2">
            <span className="flex min-w-0 flex-1 items-center gap-2 text-sm text-slate-700">
              <BellSlashIcon className="h-5 w-5 shrink-0 text-slate-600" aria-hidden />
              <span className="min-w-0 break-words">
                {t("settingsPushNewMessages")} · {t("settingsPushOff")}
              </span>
            </span>
            <button
              type="button"
              className="btn-primary min-h-11 shrink-0 px-3 text-sm"
              disabled={enablingPush}
              aria-busy={enablingPush || undefined}
              onClick={onEnablePush}
            >
              {enablingPush ? t("commonLoading") : t("settingsPushEnable")}
            </button>
          </div>
        )}
        {expanded && (
          <ul ref={list} className="native-scroll min-h-0 divide-y divide-stone-100 overflow-y-auto px-2" role="list">
            {notifications.map((notification, index) => {
              const message = notification.message;
              const sender = message?.sender_member_id ? members.get(message.sender_member_id) : null;
              const name = sender?.nickname ?? t("importantSystemSender");
              const preview = buildPreview(message, t);
              const text = index === 0 && count > 1 ? t("importantLatest", { preview: preview.text }) : preview.text;
              const active = typeof IntersectionObserver === "undefined" || seen.has(notification.id);
              return (
                <li key={notification.id} data-notice-id={notification.id} className="flex items-center gap-1 py-1">
                  <button
                    type="button"
                    className="native-press flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-stone-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
                    title={name + " · " + text}
                    onClick={() => {
                      panel.current?.close();
                      onSelect(notification);
                    }}
                  >
                    <PreviewIcon session={session} message={message} text={preview.iconText} active={active} />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1">
                        <span className="min-w-0 max-w-full flex-[1_1_4em] truncate text-sm font-semibold text-ink" title={name} dir="auto">{name}</span>
                        <time className="max-w-full text-xs tabular-nums text-slate-600 [overflow-wrap:anywhere]" dateTime={notification.created_at}>
                          {formatTime(notification.created_at, language)}
                        </time>
                      </span>
                      <span className="block truncate text-sm text-slate-700" title={text}>{text}</span>
                      <ReadStateLine active={active} session={session} notificationId={notification.id} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tool-icon-button native-press !bg-transparent !text-slate-600 hover:!bg-rose-50 hover:!text-rose-700"
                    aria-label={t("importantRemove") + " · " + name}
                    title={t("importantRemove")}
                    onClick={() => {
                      panel.current?.close();
                      onRemove(notification);
                    }}
                  >
                    <BellSlashIcon className="h-5 w-5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </dialog>
    </>
  );
}

function buildPreview(
  message: Message | null,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): { text: string; iconText: string } {
  if (!message) {
    return { text: t("importantDeletedMessage"), iconText: "!" };
  }
  if (message.deleted_at) {
    return { text: t("importantDeletedMessage"), iconText: "!" };
  }

  if (message.message_type === "system") {
    return {
      text: truncate(localizeSystemMessage(message, t), 40),
      iconText: "!",
    };
  }

  if (message.message_type === "image") {
    return { text: t("importantImagePreview"), iconText: "" };
  }

  if (message.message_type === "audio") {
    return {
      text: t("importantAudioPreview", {
        duration: formatDuration(message.audio_duration_ms ?? 0),
      }),
      iconText: "",
    };
  }

  if (message.message_type === "location") {
    return { text: t("importantLocationPreview"), iconText: "" };
  }

  return {
    text: truncate(message.effect_caption || message.content || "", 40),
    iconText: "!",
  };
}

function PreviewIcon({
  session,
  message,
  text,
  active,
}: {
  session: LocalSession;
  message: Message | null;
  text: string;
  active: boolean;
}) {
  const imageMedia = useResolvedMedia(
    session,
    message?.message_type === "image" && !message.deleted_at
      ? message.image_url
      : null,
    { messageId: message?.id ?? null, enabled: active },
  );
  const imageUrl = imageMedia.url;

  if (message?.message_type === "image" && message.image_url && !message.deleted_at) {
    if (!imageUrl) {
      return (
        <span
          aria-hidden="true"
          className={`flex h-9 w-9 shrink-0 rounded-xl bg-white/70 ring-1 ring-white/80 ${
            imageMedia.status === "error" ? "opacity-60" : "opacity-90"
          }`}
        />
      );
    }
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imageUrl}
        decoding="async"
        sizes="2.25rem"
        alt=""
        className="h-9 w-9 shrink-0 rounded-xl object-cover shadow-[0_5px_12px_rgba(71,64,49,0.1)] ring-1 ring-white/80"
        draggable={false}
      />
    );
  }

  const src =
    message?.message_type === "audio"
      ? "/ui-icons/voice.png"
      : message?.message_type === "location"
        ? "/ui-icons/location.png"
        : null;

  if (src && !message?.deleted_at) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/90 shadow-[0_5px_12px_rgba(71,64,49,0.08)] ring-1 ring-white/80">
        {/* Use the same local URL that the service worker precaches. */}
        <Image src={src} alt="" width={24} height={24} unoptimized className="h-6 w-6 object-contain" />
      </span>
    );
  }

  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/90 text-sm font-semibold text-amber-700 shadow-[0_5px_12px_rgba(71,64,49,0.08)] ring-1 ring-white/80">
      {text}
    </span>
  );
}

function ReadStateLine({
  active,
  session,
  notificationId,
}: {
  active: boolean;
  session: LocalSession;
  notificationId: string;
}) {
  const { t } = useLanguage();
  const [state, setState] = useState<ImportantNotificationReadState | null>();
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    void getImportantNotificationReadState(session, notificationId)
      .catch(() => null)
      .then(result => {
        if (!cancelled && isMessageContextCurrent(context)) setState(result);
      });
    return () => { cancelled = true; };
  }, [active, notificationId, session]);
  if (!state) {
    return (
      <span className="mt-0.5 block truncate text-xs text-slate-600">
        {t(state === null ? "importantReadUnavailable" : "importantReadLoading")}
      </span>
    );
  }

  const unreadNames = state.unreadNicknames.slice(0, 3).join(", ");
  const extra =
    state.unreadNicknames.length > 3
      ? ` +${state.unreadNicknames.length - 3}`
      : "";
  const summary = t("importantReadSummary", {
    read: state.readCount,
    unread: state.unreadCount,
  });
  const unreadSummary =
    state.unreadCount > 0 && unreadNames
      ? ` / ${t("importantUnreadMembers", { names: `${unreadNames}${extra}` })}`
      : "";

  return (
    <span
      className="mt-0.5 block truncate text-xs text-slate-600"
      title={`${summary}${unreadSummary}`}
    >
      {summary}
      {unreadSummary}
    </span>
  );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
