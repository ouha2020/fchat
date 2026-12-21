"use client";

import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useRef } from "react";

import { loadSession, subscribeSessionChanges, type LocalSession } from "@/lib/authLocal";
import { foregroundInterval, inForeground } from "@/lib/foreground";
import { messageIdentityMatches } from "@/lib/messageCacheLifecycle";
import { updatePushPresence } from "@/lib/pushNotificationService";

export default function AppPresenceTracker() {
  const currentPage = pageName(usePathname());
  const active = useRef<{ session: LocalSession; page: string; sentAt: number } | null>(null);

  const report = useEffectEvent((visible: boolean) => {
    const previous = active.current;
    const session = visible ? loadSession() : null;
    if (previous && !messageIdentityMatches(session, previous.session)) {
      active.current = null;
      if (navigator.onLine !== false) {
        updatePushPresence(previous.session, false, true, previous.page);
      }
    }
    if (!session || !inForeground()) return;
    const now = performance.now();
    if (active.current?.page === currentPage && now - active.current.sentAt < 200) return;
    updatePushPresence(session, true, false, currentPage);
    active.current = { session, page: currentPage, sentAt: now };
  });

  // The layout survives client navigation. Only real document or identity
  // changes can retire presence, never a page component's cleanup.
  useEffect(() => {
    const sync = () => report(inForeground());
    const hide = () => report(false);
    const stopHeartbeat = foregroundInterval(sync, 30_000);
    const unsubscribe = subscribeSessionChanges(() => {
      if (!active.current || !messageIdentityMatches(loadSession(), active.current.session)) sync();
    });
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("pagehide", hide);
    window.addEventListener("beforeunload", hide);
    return () => {
      unsubscribe();
      stopHeartbeat();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("beforeunload", hide);
    };
  }, []);

  useEffect(() => {
    report(inForeground());
  }, [currentPage]);

  return null;
}

function pageName(pathname: string | null): string {
  if (!pathname || pathname === "/") return "home";
  const firstSegment = pathname.split("/").filter(Boolean)[0];
  return firstSegment ?? "app";
}
