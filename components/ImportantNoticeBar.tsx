"use client";

import { BellAlertIcon, BellIcon, BellSlashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import Image from "next/image";
import Link from "next/link";
import { noteLabel } from "@/lib/notes/labels";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useLanguage } from "@/components/LanguageProvider";
import type { LocalSession } from "@/lib/authLocal";
import { formatTime } from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";
import { getImportantNotificationReadState } from "@/lib/importantNotificationService";
import type { ChatPushState } from "@/lib/messagePushClient";
import { getPushSupportState, PUSH_STATE_CHANGED_EVENT } from "@/lib/pushNotificationService";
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
  noteUnread?: number;
  status?: "loading" | "failed";
  members: Map<string, FamilyMember>;
  onSelect: (notification: ImportantNotification) => void;
  onRemove: (notification: ImportantNotification) => void;
  onClose: () => void;
  pushState: ChatPushState | null;
  changingPush: boolean;
  pushError: string | null;
  onChangePush: (enabled: boolean) => void;
}

export default function ImportantNoticeBar({
  session, notifications, noteUnread, status: noticeStatus, members, onSelect, onRemove, onClose,
  pushState, changingPush, pushError, onChangePush,
}: Props) {
  const { language, t } = useLanguage();
  const panel = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState<Set<string>>(() => new Set());

  useLayoutEffect(() => {
    panel.current?.showModal();
  }, []);

  // A denied permission can remove the focused action while the dialog is open.
  useEffect(() => {
    if (panel.current?.open && !panel.current.contains(document.activeElement)) {
      closeButtonRef.current?.focus({ preventScroll: true });
    }
  }, [pushState, changingPush]);

  useEffect(() => {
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
  }, [notifications]);

  const count = notifications.length;
  const title = count ? t("importantTitle") + " " + t("importantCount", { count }) : t("settingsPushTitle");
  const support = getPushSupportState();
  const hint = support.isIos && !support.isStandalone
    ? [t("settingsPushIosGuide1"), t("settingsPushIosGuide2"), t("settingsPushIosGuide3"), t("settingsPushIosGuide4")].join(" → ")
    : !support.supported ? t(support.reason === "missing_vapid_key" ? "settingsPushMissingConfig" : "settingsPushUnsupported")
    : support.permission === "denied" ? t("settingsPushDenied") : null;
  const enabled = pushState?.enabled === true;
  const status = changingPush || !pushState ? t("commonLoading")
    : pushState.failed ? t("settingsUnknownPush")
    : t(enabled ? "settingsPushOn" : "settingsPushOff");

  return (
    <dialog
      ref={panel}
      id="chat-notification-panel"
      aria-labelledby="chat-notification-title"
      className="chat-notice-panel"
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      onClose={onClose}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-stone-100 py-1 pl-4 pr-2">
        {count ? <BellAlertIcon className="h-5 w-5 shrink-0 text-amber-700" aria-hidden />
          : <BellIcon className="h-5 w-5 shrink-0 text-brand-800" aria-hidden />}
        <h2 id="chat-notification-title" className="min-w-0 flex-1 text-base font-semibold text-ink [overflow-wrap:anywhere]">
          {title}
        </h2>
        <button
          ref={closeButtonRef}
          type="button"
          aria-label={t("importantCollapse") + " " + t(count ? "importantTitle" : "settingsPushTitle")}
          className="tool-icon-button native-press !bg-transparent"
          onClick={() => panel.current?.close()}
        >
          <XMarkIcon className="tool-icon" aria-hidden />
        </button>
      </div>
      <div className="chat-notice-controls native-scroll shrink-0 overflow-y-auto border-b border-stone-100 bg-brand-50/60 px-4 py-2 text-sm [overflow-wrap:anywhere]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium text-ink">{t(count ? "settingsPushTitle" : "settingsPushNewMessages")}</p>
            {!hint && <p role="status" className="mt-0.5 text-slate-600">
              {count > 0 && t("settingsPushNewMessages") + " · "}{status}
            </p>}
          </div>
          {!hint && pushState && (pushState.failed ? (
            <button type="button" className="btn-secondary shrink-0" onClick={() => {
              window.dispatchEvent(new Event(PUSH_STATE_CHANGED_EVENT));
            }}>
              {t("settingsPushRecheck")}
            </button>
          ) : (
            <button type="button"
              className={`${enabled ? "btn-secondary" : "btn-primary"} max-w-[56%] shrink-0 px-3 aria-disabled:opacity-60`}
              aria-disabled={changingPush}
              aria-busy={changingPush || undefined}
              onClick={() => { if (!changingPush) onChangePush(!enabled); }}
            >
              {t(enabled ? "settingsPushDisable" : "settingsPushEnable")}
            </button>
          ))}
        </div>
        {hint && <p role="status" className="mt-1 text-slate-600">{hint}</p>}
        {pushError && !hint && <p role="alert" className="mt-1 text-rose-800">{pushError}</p>}
      </div>
      {noteUnread !== undefined && <Link className="native-press flex min-h-11 items-center justify-between gap-2 px-4 py-2 font-semibold text-brand-800"
        href="/notes?inbox=1" prefetch={false} onNavigate={() => panel.current?.close()}>
        {noteLabel[language].name} · {noteLabel[language].inbox}
        <span>{noteUnread || ""} ›</span>
      </Link>}
      {noticeStatus && <p className="px-4 py-3 text-sm text-slate-600" role="status">
        {t(noticeStatus === "loading" ? "commonLoading" : "importantLoadFailed")}
      </p>}
      {count > 0 && (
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
