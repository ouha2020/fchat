"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { loadSession } from "@/lib/authLocal";
import { foregroundInterval, inForeground } from "@/lib/foreground";
import { updatePushPresence } from "@/lib/pushNotificationService";

export default function AppPresenceTracker() {
  const pathname = usePathname();
  const currentPage = pageName(pathname);
  const pageRef = useRef(currentPage);
  const lastActiveSentRef = useRef(-Infinity);
  const inactiveRef = useRef(false);

  const syncHeartbeatRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let stopHeartbeat: (() => void) | null = null;

    const sendActive = (force = false) => {
      const page = pageRef.current;
      // Chat owns a tighter presence loop for message Push suppression.
      if (page === "chat" || !inForeground()) return;
      const session = loadSession();
      if (!session) return;
      const now = performance.now();
      if (force || inactiveRef.current || now - lastActiveSentRef.current >= 200) {
        updatePushPresence(session, true, false, page);
        lastActiveSentRef.current = now;
      }
      inactiveRef.current = false;
    };

    const sendInactive = () => {
      const page = pageRef.current;
      if (page === "chat") return;
      const session = loadSession();
      if (!inactiveRef.current && session && navigator.onLine !== false) {
        updatePushPresence(session, false, true, page);
      }
      inactiveRef.current = true;
    };

    const syncHeartbeat = () => {
      if (pageRef.current === "chat") {
        stopHeartbeat?.();
        stopHeartbeat = null;
        return;
      }
      if (!stopHeartbeat) {
        stopHeartbeat = foregroundInterval(() => sendActive(), 30_000);
      }
    };
    syncHeartbeatRef.current = syncHeartbeat;

    const handleResume = () => {
      if (pageRef.current === "chat") return;
      if (!inForeground()) {
        sendInactive();
        return;
      }
      syncHeartbeat();
      sendActive();
    };

    const handleHide = () => {
      if (pageRef.current === "chat") return;
      sendInactive();
    };

    syncHeartbeat();
    handleResume();
    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("focus", handleResume);
    window.addEventListener("online", handleResume);
    window.addEventListener("pageshow", handleResume);
    window.addEventListener("pagehide", handleHide);
    window.addEventListener("beforeunload", handleHide);
    return () => {
      syncHeartbeatRef.current = null;
      stopHeartbeat?.();
      stopHeartbeat = null;
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("online", handleResume);
      window.removeEventListener("pageshow", handleResume);
      window.removeEventListener("pagehide", handleHide);
      window.removeEventListener("beforeunload", handleHide);
    };
  }, []);

  useEffect(() => {
    const previousPage = pageRef.current;
    pageRef.current = currentPage;
    syncHeartbeatRef.current?.();
    if (previousPage === currentPage) return;
    if (currentPage === "chat" || !inForeground()) return;
    const session = loadSession();
    if (!session) return;
    // Update active page without emitting an intermediate active:false.
    updatePushPresence(session, true, false, currentPage);
    lastActiveSentRef.current = performance.now();
    inactiveRef.current = false;
  }, [currentPage]);

  return null;
}

function pageName(pathname: string | null): string {
  if (!pathname || pathname === "/") return "home";
  const firstSegment = pathname.split("/").filter(Boolean)[0];
  return firstSegment ?? "app";
}
