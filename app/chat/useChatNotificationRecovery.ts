"use client";

import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { LocalSession } from "@/lib/authLocal";
import { inForeground } from "@/lib/foreground";
import { syncMessages } from "@/lib/messageSync";
import { isUuid } from "@/lib/security";
import type { Message } from "@/types/message";

export type NotificationTarget = { id: string; focus?: boolean; entry?: boolean };

interface PushReceivedMessage {
  type?: string;
  familyId?: string | null;
  messageId?: string | null;
  openedFromNotification?: boolean;
  scheduleItemId?: string | null;
}

interface Options {
  session: LocalSession | null;
  retryNonce: number;
  fetchPushMessageNow: (id: string) => Promise<boolean>;
  handleSyncedMessages: (messages: Message[]) => void;
  markScheduleAttention: (session: LocalSession) => void;
  setNotificationTarget: Dispatch<SetStateAction<NotificationTarget | null>>;
}

// A notification click and a foreground resume can describe the same target.
// Only an explicit click or a changed URL should move an existing reader.
export function useChatNotificationRecovery({
  session, retryNonce, fetchPushMessageNow, handleSyncedMessages, markScheduleAttention, setNotificationTarget,
}: Options) {
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const { signal } = controller;
    let lastTarget: string | null = null;
    const pending = new Set<string>();
    const selectTarget = (id: string | null) => {
      lastTarget = id;
      setNotificationTarget(current => current?.id === id ? current : id ? { id } : null);
    };
    const syncVisibleMessages = () => {
      if (signal.aborted || !inForeground()) return;
      void syncMessages(session, { onMessages: handleSyncedMessages }).catch(() => undefined);
    };
    const fetchMessage = (id: string) => {
      if (pending.has(id)) return;
      pending.add(id);
      void fetchPushMessageNow(id).catch(() => false).then(fetched => {
        pending.delete(id);
        if (signal.aborted || fetched || !inForeground()) return;
        // Never release the mask of a newer notification on a late failure.
        if (id === lastTarget) {
          setNotificationTarget(current => current?.entry && current.id === id ? null : current);
        }
        syncVisibleMessages();
      });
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
        }
        const target = data.openedFromNotification === true || targetId === data.messageId;
        if (target) selectTarget(data.messageId);
        fetchMessage(data.messageId);
        return;
      }

      syncVisibleMessages();
    };

    const recoverTarget = () => {
      if (!inForeground()) return;
      const param = new URLSearchParams(window.location.search).get("mid");
      const mid = isUuid(param) ? param : null;
      if (mid !== lastTarget) selectTarget(mid);
      if (mid) fetchMessage(mid);
    };
    navigator.serviceWorker?.addEventListener("message", handleServiceWorkerMessage, { signal });
    document.addEventListener("visibilitychange", recoverTarget, { signal });
    window.addEventListener("pageshow", event => {
      if (event.persisted) recoverTarget();
    }, { signal });
    for (const event of ["focus", "online", "popstate"]) {
      window.addEventListener(event, recoverTarget, { signal });
    }
    recoverTarget();
    return () => controller.abort();
  }, [fetchPushMessageNow, handleSyncedMessages, markScheduleAttention, retryNonce, session, setNotificationTarget]);
}
