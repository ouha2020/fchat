export function inForeground() {
  return document.visibilityState === "visible" && navigator.onLine !== false;
}

/** Don't just ignore callbacks while a page is hidden. Stop the timer and
 * recreate it only once the page can do useful work again. */
export function foregroundInterval(callback: () => void, ms: number) {
  let timer: number | undefined;
  let suspended = false;
  function update() {
    if (!suspended && inForeground()) {
      timer ??= window.setInterval(() => { if (!suspended && inForeground()) callback(); }, ms);
    } else {
      window.clearInterval(timer);
      timer = undefined;
    }
  }
  const suspend = () => { suspended = true; update(); };
  const restore = () => { suspended = false; update(); };
  update();
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", restore);
  document.addEventListener("visibilitychange", update);
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", restore);
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}
