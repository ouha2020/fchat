"use client";

import type { LocalSession } from "./authLocal";

export function updatePushPresence(
  session: LocalSession,
  isActive: boolean,
  keepalive = false,
  currentPage = "app",
): void {
  fetch("/api/push/presence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      memberId: session.member_id,
      memberToken: session.member_token,
      currentPage,
      isActive,
    }),
    keepalive,
  }).catch(() => undefined);
}
