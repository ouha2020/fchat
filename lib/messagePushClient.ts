"use client";

import type { LocalSession } from "./authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext,
  type MessageCacheContext } from "./messageCacheLifecycle";

// Chat needs one flag for local sound, never the settings form or permission
// prompts. Only load the subscription code on a device with permission.
export function watchMessagePush(session: LocalSession, publish: (enabled: boolean) => void) {
  const context = captureMessageCacheContext(session);
  let retired = false;
  let revision = 0;
  let timer: number | undefined;
  const refresh = async () => {
    const current = ++revision;
    const wanted = () => !retired && current === revision && isMessageContextCurrent(context);
    if (!wanted()) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") {
      publish(false);
      return;
    }
    try {
      const { checkPushSubscriptionHealth } = await import("./pushNotificationService");
      if (!wanted()) return;
      const status = await checkPushSubscriptionHealth(session);
      if (wanted()) publish(status === "ok" || status === "resubscribed");
    } catch {
      if (wanted()) publish(false);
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
    document.removeEventListener("visibilitychange", resume);
    publish(false);
    unwatch();
  };
  const unwatch = watchMessageContext(context, stop);
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
  window.addEventListener("pageshow", onShow);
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
