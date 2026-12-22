import { beginMemberCheck } from "./lib/documentMemberCheck";
import { MESSAGE_SESSION_KEY } from "./lib/messageCacheLifecycle";

// Share the validation code with member routes without a second chunk request.
// Guests, router prefetches and hidden documents never initialize the RPC
// client here or send a validation.
let entry: AbortController | undefined;

const path = location.pathname;
if ((path === "/" || path === "/chat" || path === "/schedule" ||
    path === "/album" || path === "/me" || path === "/members" || path === "/settings") &&
    document.visibilityState === "visible" && navigator.onLine !== false) {
  try {
    if (localStorage.getItem(MESSAGE_SESSION_KEY)) {
      entry = new AbortController();
      const { signal } = entry;
      window.addEventListener("pagehide", cancelEntry, { signal });
      window.addEventListener("popstate", cancelEntry, { signal });
      window.addEventListener("offline", cancelEntry, { signal });
      document.addEventListener("visibilitychange", cancelEntry, { signal });
      if (!beginMemberCheck(path, entry)) cancelEntry();
    }
  } catch { cancelEntry(); }
}

function cancelEntry() {
  entry?.abort();
  entry = undefined;
}

export function onRouterTransitionStart() {
  cancelEntry();
}
