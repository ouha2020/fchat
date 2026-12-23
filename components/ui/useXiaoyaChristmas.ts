import { useSyncExternalStore } from "react";

// All portraits on a page share one local-midnight timer, including message avatars.
const listeners = new Set<() => void>();
let timer: number | undefined;

function isChristmas() {
  const today = new Date();
  return today.getMonth() === 11 && today.getDate() >= 23 && today.getDate() <= 26;
}

function scheduleMidnight() {
  window.clearTimeout(timer);
  if (document.visibilityState === "hidden") return;
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  timer = window.setTimeout(refresh, midnight.getTime() - Date.now());
}

function refresh() {
  scheduleMidnight();
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    scheduleMidnight();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    }
  };
}

export function useXiaoyaChristmas() {
  // A prerendered page has no knowledge of the viewer's time zone.
  return useSyncExternalStore(subscribe, isChristmas, () => false);
}
