"use client";

import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useRef } from "react";

import { loadSession, subscribeSessionChanges, type LocalSession } from "@/lib/authLocal";
import { foregroundInterval, inForeground } from "@/lib/foreground";
import { messageIdentityMatches } from "@/lib/messageCacheLifecycle";
import { updatePushPresence } from "@/lib/appPresence";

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
    let listeners: AbortController | undefined;
    const updateSession = () => {
      const session = loadSession();
      if (!session) {
        if (active.current) hide();
        listeners?.abort();
        listeners = undefined;
        return;
      }
      if (!listeners) {
        listeners = new AbortController();
        const { signal } = listeners;
        signal.addEventListener("abort", foregroundInterval(sync, 30_000), { once: true });
        document.addEventListener("visibilitychange", sync, { signal });
        for (const event of ["focus", "online", "offline", "pageshow"]) {
          window.addEventListener(event, sync, { signal });
        }
        window.addEventListener("pagehide", hide, { signal });
        window.addEventListener("beforeunload", hide, { signal });
      }
      if (!active.current || !messageIdentityMatches(session, active.current.session)) sync();
    };
    const unsubscribe = subscribeSessionChanges(updateSession);
    updateSession();
    return () => {
      unsubscribe();
      listeners?.abort();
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
