"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { LocalSession } from "@/lib/authLocal";
import { createLatestRequestGate } from "@/lib/latestRequest";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import {
  checkPushSubscriptionHealth,
  DEFAULT_PUSH_PREFERENCES,
  getCurrentPushSubscription,
  getPushPreferences,
  getPushSupportState,
  savePushPreferences,
  subscribeToPush,
  unsubscribePush,
  type PushPreferences,
  type PushSupportState,
} from "@/lib/pushNotificationService";

export function usePushNotificationControls(
  session: LocalSession | null,
  { syncOnResume = true } = {},
) {
  const refreshRequests = useRef(createLatestRequestGate());
  const [support, setSupport] = useState<PushSupportState | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [preferences, setPreferences] = useState<PushPreferences>(
    DEFAULT_PUSH_PREFERENCES,
  );
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const latest = refreshRequests.current.begin();
    if (!session) {
      setSupport(null);
      setEnabled(false);
      setPreferences(DEFAULT_PUSH_PREFERENCES);
      return;
    }

    const context = captureMessageCacheContext(session);
    const current = () => latest() && isMessageContextCurrent(context);
    const nextSupport = getPushSupportState();
    setSupport(nextSupport);
    setPreferences(getPushPreferences(session));
    try {
      const subscription = await getCurrentPushSubscription();
      if (!current()) return;
      setEnabled(Boolean(subscription));
      if (subscription && syncOnResume) {
        const status = await checkPushSubscriptionHealth(session).catch(() => null);
        if (current() && status && status !== "ok" && status !== "resubscribed") {
          setEnabled(false);
        }
      }
    } catch {
      if (current()) setEnabled(false);
    }
  }, [session, syncOnResume]);

  useEffect(() => {
    const requests = refreshRequests.current;
    const handleFocus = () => {
      if (!document.hidden) void refresh();
    };

    if (busy) return;
    void refresh();
    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    return () => {
      requests.invalidate();
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [refresh, busy]);

  const enable = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    try {
      await subscribeToPush(session, { ...preferences, messagesEnabled: true });
      setPreferences(getPushPreferences(session));
      setEnabled(true);
    } finally {
      setBusy(false);
    }
  }, [preferences, session]);

  const disable = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    try {
      await unsubscribePush(session);
      setEnabled(false);
    } finally {
      setBusy(false);
    }
  }, [session]);

  const updatePreference = useCallback(
    async <K extends keyof PushPreferences>(
      key: K,
      value: PushPreferences[K],
    ) => {
      if (!session) return;
      const next = { ...preferences, [key]: value };
      setPreferences(next);
      savePushPreferences(session, next);

      if (!enabled) return;
      setBusy(true);
      try {
        await subscribeToPush(session, next);
        setEnabled(true);
      } finally {
        setBusy(false);
      }
    },
    [enabled, preferences, session],
  );

  return {
    support,
    enabled,
    preferences,
    busy,
    refresh,
    enable,
    disable,
    updatePreference,
  };
}
