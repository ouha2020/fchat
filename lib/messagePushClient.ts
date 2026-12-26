"use client";

import type { LocalSession } from "./authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext,
  type MessageCacheContext } from "./messageCacheLifecycle";

const PREF_PREFIX = "family-chat:push-preferences:";
const PUSH_STATE_CHANGED_EVENT = "family-chat:push-state-changed";

export interface ChatPushState {
  enabled: boolean;
  canEnable: boolean;
  failed?: boolean;
}

function isManuallyStopped(session: LocalSession): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(`${PREF_PREFIX}${session.family_id}:${session.member_id}`);
    if (!raw) return false;
    const stored = JSON.parse(raw) as { messagesEnabled?: unknown };
    return stored?.messagesEnabled === false;
  } catch {
    return false;
  }
}

function isBrowserPushCapable(): boolean {
  if (
    typeof window === "undefined" ||
    !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    typeof Notification === "undefined"
  ) {
    return false;
  }
  const ua = navigator.userAgent.toLowerCase();
  const isIos = /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (!isIos) return true;
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true,
  );
}

// Chat uses subscription status for the unread badge, vibration, and the header
// bell. A passive check never needs to request notification permission.
export function watchMessagePush(session: LocalSession, publish: (state: ChatPushState) => void) {
  const context = captureMessageCacheContext(session);
  let retired = false;
  let revision = 0;
  let timer: number | undefined;
  const refresh = async () => {
    const current = ++revision;
    const wanted = () => !retired && current === revision && isMessageContextCurrent(context);
    if (!wanted()) return;
    if (!isBrowserPushCapable() || Notification.permission === "denied") {
      publish({ enabled: false, canEnable: false });
      return;
    }
    // A deliberate stop allows manual re-enabling, never a background subscription.
    if (Notification.permission === "default" || isManuallyStopped(session)) {
      publish({ enabled: false, canEnable: true });
      return;
    }
    try {
      const { resolveChatPushState } = await import("./pushNotificationService");
      if (!wanted()) return;
      const state = await resolveChatPushState(session);
      if (wanted()) publish(state);
    } catch {
      if (wanted()) publish({ enabled: false, canEnable: false, failed: true });
    }
  };
  const resume = () => {
    window.clearTimeout(timer);
    if (!document.hidden) timer = window.setTimeout(() => {
      if (!document.hidden) void refresh();
    }, 100);
  };
  const onShow = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
  const stop = () => {
    retired = true;
    window.clearTimeout(timer);
    window.removeEventListener("focus", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("pageshow", onShow);
    window.removeEventListener(PUSH_STATE_CHANGED_EVENT, resume);
    document.removeEventListener("visibilitychange", resume);
    publish({ enabled: false, canEnable: false });
    unwatch();
  };
  const unwatch = watchMessageContext(context, stop);
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
  window.addEventListener("pageshow", onShow);
  window.addEventListener(PUSH_STATE_CHANGED_EVENT, resume);
  document.addEventListener("visibilitychange", resume);
  void refresh();
  return stop;
}

// Do not spend the only retry while the network is still down. Retire it
// before the server's pending-delivery window. No persistent outbox or token.
function waitForNetwork(context: MessageCacheContext, deadline: number): Promise<boolean> {
  if (!isMessageContextCurrent(context) || Date.now() >= deadline) return Promise.resolve(false);
  if (typeof navigator === "undefined" || navigator.onLine !== false) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = (online: boolean) => {
      clearTimeout(timer);
      window.removeEventListener("online", resume);
      unwatch();
      resolve(online && Date.now() < deadline);
    };
    const resume = () => finish(true);
    const unwatch = watchMessageContext(context, () => finish(false));
    const timer = setTimeout(() => finish(false), deadline - Date.now());
    window.addEventListener("online", resume);
  });
}

export function requestMessagePush(
  session: LocalSession,
  messageId: string,
): void {
  const context = captureMessageCacheContext(session);
  const deadline = Date.now() + 30_000;
  const request = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch("/api/push/send-message-notification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberId: session.member_id,
          memberToken: session.member_token,
          messageId,
        }),
        keepalive: true,
        signal: controller.signal,
      });
      if (!response.ok) return response.status < 500;
      return (await response.json()).ok === true;
    } finally {
      clearTimeout(timer);
    }
  };

  // The server claims each message once. A lost HTTP request can be retried
  // safely, but individual provider failures belong to the server's queue.
  const dispatch = async () => {
    if (!isMessageContextCurrent(context)) return;
    try {
      if (await request()) return;
    } catch {
      // A network change may interrupt the POST before it reaches the server.
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (await waitForNetwork(context, deadline) && isMessageContextCurrent(context)) await request();
  };
  void dispatch().catch(() => undefined);
}
