"use client";

import { useCallback, useEffect, useState } from "react";

// Only a local retry guard. The mail provider may enforce longer limits.
// Absolute time also covers a backgrounded tab with a suspended timer.
export function useMailCooldown() {
  const [deadline, setDeadline] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const start = useCallback(() => {
    setDeadline(Date.now() + 60_000);
    setSeconds(60);
  }, []);

  useEffect(() => {
    if (!deadline) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  return { seconds, start };
}

export function isMailRateLimit(error: unknown) {
  return error instanceof Error && error.message === "rate_limited";
}
