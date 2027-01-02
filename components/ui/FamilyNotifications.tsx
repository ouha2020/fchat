"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";
import { BellAlertIcon, BellIcon, BellSlashIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "@/components/LanguageProvider";
import { useDialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import type { LocalSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { dismissImportantNotification, getDismissedImportantIds } from "@/lib/importantNotificationPreference";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext } from "@/lib/messageCacheLifecycle";
import { isMessageVisibleToSession } from "@/lib/messageList";
import { watchMessagePush, type ChatPushState } from "@/lib/messagePushClient";
import { noteLabel } from "@/lib/notes/labels";
import { noteUnreadCount } from "@/lib/notes/model";
import { fetchNotes } from "@/lib/notes/service";
import { isUuid } from "@/lib/security";
import type { ImportantNotification } from "@/types/importantNotification";
import type { FamilyMember } from "@/types/member";

const ImportantNoticeBar = dynamic(() => import("@/components/ImportantNoticeBar"), { ssr: false });

export function indexFamilyNotices(session: LocalSession | null, importantNotifications: ImportantNotification[]) {
  const m = new Map<string, ImportantNotification>();
  if (!session) return m;
  importantNotifications.forEach((notification) => {
    const message = notification.message;
    if (notification.removed_at || notification.family_id !== session.family_id) return;
    if (message && (message.id !== notification.message_id || message.recipient_member_id ||
        !isMessageVisibleToSession(message, session))) return;
    m.set(notification.message_id, notification);
  });
  return m;
}

export function useFamilyPush(session: LocalSession | null) {
  const { t } = useLanguage();
  const toast = useToast();
  const pushEnabledRef = useRef(false);
  const [pushState, setPushState] = useState<ChatPushState | null>(null);
  const [changingPush, setChangingPush] = useState(false);
  const changingPushRef = useRef(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const applyPushState = useCallback((state: ChatPushState | null) => {
    pushEnabledRef.current = state?.enabled ?? false;
    setPushState(state);
  }, []);

  useEffect(() => {
    applyPushState(null);
    if (!session) return;
    return watchMessagePush(session, applyPushState);
  }, [session, applyPushState]);

  // Keep the operation alive if the panel is closed while the OS asks for permission.
  async function changePush(enabled: boolean) {
    if (!session || changingPushRef.current) return;
    const context = captureMessageCacheContext(session);
    changingPushRef.current = true;
    setChangingPush(true);
    setPushError(null);
    try {
      const { getPushPreferences, subscribeToPush, unsubscribePush } = await import("@/lib/pushNotificationService");
      if (!isMessageContextCurrent(context)) return;
      if (enabled) {
        await subscribeToPush(session, { ...getPushPreferences(session), messagesEnabled: true });
      } else {
        await unsubscribePush(session);
      }
      if (!isMessageContextCurrent(context)) return;
      applyPushState({ enabled, canEnable: !enabled });
      toast.success(t(enabled ? "settingsPushEnabledAlert" : "settingsPushDisabledAlert"));
    } catch {
      if (!isMessageContextCurrent(context)) return;
      if (typeof Notification !== "undefined" && Notification.permission === "denied") {
        applyPushState({ enabled: false, canEnable: false });
      } else {
        setPushError(t(enabled ? "settingsPushEnableFailed" : "settingsPushDisableFailed"));
      }
    } finally {
      changingPushRef.current = false;
      setChangingPush(false);
    }
  }

  return { pushEnabledRef, pushState, changingPush, pushError, changePush, setPushError };
}

type NoticeProps = Pick<ComponentProps<typeof ImportantNoticeBar>,
  "session" | "notifications" | "members" | "onSelect" | "onRemove"> & {
  noteUnread: number;
  count?: number;
  push: ReturnType<typeof useFamilyPush>;
  onToggle?: (open: boolean) => void;
  status?: "loading" | "failed";
};

export function FamilyNotifications({ push, onToggle, notifications, count = notifications.length, noteUnread, ...panel }: NoticeProps) {
  const { language, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const { pushState, changingPush, pushError, changePush, setPushError } = push;
  const noticeCount = count + noteUnread;
  const bellLabel = noteUnread ? noteLabel[language].inbox + " " + noteUnread + " · " + t("settingsPushTitle") : noticeCount
    ? t("importantExpand") + " " + t("importantTitle") + " " + t("importantCount", { count: noticeCount }) + " · " + t("settingsPushTitle")
    : t("settingsPushTitle");
  const Bell = noticeCount ? BellAlertIcon : pushState?.canEnable ? BellSlashIcon : BellIcon;

  return <>
    <button type="button"
      className={noticeCount ? "chat-notice-trigger native-press" : "chat-push-trigger native-press"}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? "chat-notification-panel" : undefined}
      aria-label={bellLabel} title={bellLabel}
      onClick={() => { setPushError(null); setOpen(true); onToggle?.(true); }}>
      <Bell className="h-5 w-5" aria-hidden />
      <span>{t("importantShort")}</span>
      {noticeCount > 0 && <span className="chat-notice-count" aria-hidden>{noticeCount > 99 ? "99+" : noticeCount}</span>}
    </button>
    {open && <ImportantNoticeBar {...panel} notifications={notifications} noteUnread={noteUnread}
      onClose={() => { setOpen(false); onToggle?.(false); }}
      pushState={pushState} changingPush={changingPush} pushError={pushError} onChangePush={changePush} />}
  </>;
}

// Outside chat, keep only badge counts while the dialog is closed. Recheck
// permissions and load the current previews when it opens, without starting a chat.
export function PageNotifications({ session, members, noteUnread }: {
  session: LocalSession; members: FamilyMember[]; noteUnread?: number;
}) {
  const { language, t } = useLanguage();
  const router = useRouter();
  const dialog = useDialog();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // Outside chat, visiting a tab shouldn't start checking or renewing subscriptions.
  const push = useFamilyPush(open ? session : null);
  const panelOpen = useEffectEvent(() => open);
  const [revision, setRevision] = useState(0);
  const [count, setCount] = useState(0);
  const [unread, setUnread] = useState(0);
  const [rows, setRows] = useState<ImportantNotification[]>([]);
  const [status, setStatus] = useState<"loading" | "failed">();
  const hasBoard = noteUnread !== undefined;
  useEffect(() => {
    const context = captureMessageCacheContext(session);
    let request = 0;
    async function refresh() {
      const id = ++request;
      const current = () => id === request && isMessageContextCurrent(context);
      if (!current() || document.hidden) return;
      if (!hasBoard) {
        void fetchNotes(session, true).then(board => {
          if (current()) setUnread(noteUnreadCount(board));
        }).catch(() => { if (current()) setUnread(0); });
      }
      try {
        const { listImportantNotifications } = await import("@/lib/importantNotificationService");
        if (!current()) return;
        const notices = await listImportantNotifications(session);
        if (!current()) return;
        const hidden = getDismissedImportantIds(session.family_id, session.member_id);
        const visible = Array.from(indexFamilyNotices(session, notices).values()).filter(n => !hidden.has(n.id));
        setCount(visible.length);
        if (panelOpen()) setRows(visible);
        setStatus(undefined);
      } catch {
        if (!current()) return;
        setCount(0);
        setRows([]);
        setStatus("failed");
      }
    }
    const resume = () => {
      if (panelOpen()) { setRows([]); setStatus("loading"); }
      void refresh();
    };
    const unwatch = watchMessageContext(context, () => {
      request++;
      setRows([]);
      setUnread(0);
      setCount(0);
      setStatus("failed");
    });
    void refresh();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      request++;
      unwatch();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [session, revision, hasBoard]);

  function select(notification: ImportantNotification) {
    if (!isMessageContextCurrent(captureMessageCacheContext(session))) return;
    if (!notification.message || !isUuid(notification.message_id)) {
      toast.info(t("importantDeletedMessage"));
      return;
    }
    dismissImportantNotification(session.family_id, session.member_id, notification.id,
      getDismissedImportantIds(session.family_id, session.member_id));
    router.push("/chat?mid=" + notification.message_id);
  }

  async function remove(notification: ImportantNotification) {
    const context = captureMessageCacheContext(session);
    const confirmed = await dialog.confirm({
      title: t("importantRemove"), message: t("importantRemoveForFamily"), confirmLabel: t("importantRemove"),
    });
    if (!confirmed || !isMessageContextCurrent(context)) return;
    try {
      const { removeImportantNotification } = await import("@/lib/importantNotificationService");
      if (!isMessageContextCurrent(context)) return;
      await removeImportantNotification(session, notification.id);
      if (isMessageContextCurrent(context)) setRevision(value => value + 1);
    } catch (error) {
      if (isMessageContextCurrent(context)) toast.error(t("importantRemoveFailed", { message: humanizeError(error, language) }));
    }
  }

  return <FamilyNotifications session={session} members={new Map(members.map(m => [m.id, m]))}
    notifications={rows} count={count} noteUnread={noteUnread ?? unread} onSelect={select} onRemove={remove}
    push={push} status={status} onToggle={visible => {
      setRows([]);
      setStatus(visible ? "loading" : undefined);
      setOpen(visible);
      if (visible) setRevision(value => value + 1);
    }} />;
}
