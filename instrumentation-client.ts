import { MESSAGE_SESSION_KEY } from "./lib/messageCacheLifecycle";

// Only a real document entry can start this work. Router prefetches, hidden
// documents and guests must not load the member SDK or send a validation.
let entry: AbortController | undefined;

const path = location.pathname;
if ((path === "/" || path === "/chat" || path === "/schedule") &&
    document.visibilityState === "visible" && navigator.onLine !== false) {
  try {
    if (localStorage.getItem(MESSAGE_SESSION_KEY)) {
      entry = new AbortController();
      const { signal } = entry;
      window.addEventListener("pagehide", cancelEntry, { signal });
      window.addEventListener("popstate", cancelEntry, { signal });
      window.addEventListener("offline", cancelEntry, { signal });
      document.addEventListener("visibilitychange", cancelEntry, { signal });
      void import("./lib/documentMemberCheck").then(({ beginMemberCheck }) => {
        if (!entry || !beginMemberCheck(path, entry)) cancelEntry();
      }).catch(cancelEntry);
    }
  } catch { /* Storage can be disabled. */ }
}

function cancelEntry() {
  entry?.abort();
  entry = undefined;
}

export function onRouterTransitionStart() {
  cancelEntry();
}
