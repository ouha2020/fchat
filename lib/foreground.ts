export function inForeground() {
  return document.visibilityState === "visible" && navigator.onLine !== false;
}

/** Don't just ignore callbacks while a page is hidden. Stop the timer and
 * recreate it only once the page can do useful work again. */
export function foregroundInterval(callback: () => void, ms: number) {
  let timer: number | undefined;
  function update() {
    if (inForeground()) {
      timer ??= window.setInterval(() => { if (inForeground()) callback(); }, ms);
    } else {
      window.clearInterval(timer);
      timer = undefined;
    }
  }
  update();
  document.addEventListener("visibilitychange", update);
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

// The Push server treats visible sessions as active for 60 seconds. Send
// inactive immediately, including on pagehide, and stop the 30s heartbeat.
export function trackPresence(send: (active: boolean, keepalive: boolean) => void) {
  let inactive = false;
  let last = -Infinity;
  const hide = () => {
    if (!inactive && navigator.onLine !== false) send(false, true);
    inactive = true;
  };
  const resume = () => {
    if (!inForeground()) return hide();
    const now = performance.now();
    if (inactive || now - last >= 200) {
      send(true, false);
      last = now;
    }
    inactive = false;
  };
  resume();
  const stop = foregroundInterval(resume, 30_000);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("pagehide", hide);
  window.addEventListener("beforeunload", hide);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("focus", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("beforeunload", hide);
    hide();
  };
}
