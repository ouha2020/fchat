"use client";

import { useEffect } from "react";
import { loadSession } from "@/lib/authLocal";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { registerAfterLoad } from "@/lib/serviceWorkerRegistration";

export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (!navigator.serviceWorker) return;
    // Rotation is origin-wide and may arrive with only a non-chat page open.
    // Read the actual browser subscription; never trust an endpoint in a hint.
    const onRotation = (event: MessageEvent) => {
      const type = event.data?.type;
      if (type !== "family-chat:subscription-changed" && type !== "family-chat:subscription-expired") return;
      const session = loadSession();
      if (!session) return;
      const context = captureMessageCacheContext(session);
      void import("@/lib/pushNotificationService").then(({ checkPushSubscriptionHealth }) => {
        if (isMessageContextCurrent(context)) return checkPushSubscriptionHealth(session, { force: true });
      }).catch(() => undefined);
    };
    navigator.serviceWorker.addEventListener("message", onRotation);
    return () => navigator.serviceWorker.removeEventListener("message", onRotation);
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    // First control requires no navigation. Leave drafts and uploads in place.
    return registerAfterLoad();
  }, []);

  return null;
}
