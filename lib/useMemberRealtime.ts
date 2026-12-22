"use client";

import { useEffect, useState } from "react";
import { loadSession } from "./authLocal";
import { isSupabaseConfigured } from "./supabaseConfig";

type RealtimeModule = typeof import("./memberRealtime");

// Warm the same chunk used by ScheduleReminderNotifier during restoration.
// Loading code is safe before validation. Only the authorized page effect
// creates a channel, with the current session and its own teardown.
export function useMemberRealtime() {
  const [sdk, setSdk] = useState<RealtimeModule | null>(null);
  useEffect(() => {
    if (!isSupabaseConfigured() || !loadSession()) return;
    let active = true;
    let pending = false;
    let timer: number | undefined;
    const load = () => {
      if (!active || pending || navigator.onLine === false) return;
      window.clearTimeout(timer);
      pending = true;
      void import("./memberRealtime").then(module => {
        if (active) setSdk(module);
      }).catch(() => {
        pending = false;
        if (active) timer = window.setTimeout(load, 15_000);
      });
    };
    load();
    window.addEventListener("online", load);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", load);
    };
  }, []);
  return sdk;
}
