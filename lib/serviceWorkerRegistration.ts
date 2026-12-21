let registering: Promise<ServiceWorkerRegistration> | undefined;

// Push opt-in can race the page's load handler. Share that registration,
// but let the next attempt retry if the browser rejects it.
export function registerAppWorker() {
  registering ??= navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .finally(() => { registering = undefined; });
  return registering;
}

export function registerAfterLoad() {
  const start = () => { void registerAppWorker().catch(() => undefined); };
  // React can mount after load on a fast connection or a cached visit.
  if (document.readyState === "complete") {
    start();
    return;
  }
  window.addEventListener("load", start, { once: true });
  return () => window.removeEventListener("load", start);
}
