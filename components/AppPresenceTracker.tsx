"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { loadSession } from "@/lib/authLocal";
import { updatePushPresence } from "@/lib/pushNotificationService";

import { trackPresence } from "@/lib/foreground";

export default function AppPresenceTracker() {
  const pathname = usePathname();

  useEffect(() => {
    const currentPage = pageName(pathname);
    // Chat owns a tighter presence loop for message Push suppression.
    if (currentPage === "chat") return;

    return trackPresence((active, keepalive) => {
      const session = loadSession();
      if (session) updatePushPresence(session, active, keepalive, currentPage);
    });
  }, [pathname]);

  return null;
}

function pageName(pathname: string | null): string {
  if (!pathname || pathname === "/") return "home";
  const firstSegment = pathname.split("/").filter(Boolean)[0];
  return firstSegment ?? "app";
}
