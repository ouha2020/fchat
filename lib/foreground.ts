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
