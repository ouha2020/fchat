import { beginMemberCheck, cancelMemberCheck } from "./lib/documentMemberCheck";
import { MESSAGE_SESSION_KEY } from "./lib/messageCacheLifecycle";

const path = location.pathname;
if ((path === "/" || path === "/chat" || path === "/schedule" ||
    path === "/notes" || path === "/album" || path === "/me" || path === "/members" || path === "/settings") &&
    document.visibilityState === "visible" && navigator.onLine !== false) {
  try {
    if (localStorage.getItem(MESSAGE_SESSION_KEY)) beginMemberCheck(path);
  } catch { cancelMemberCheck(); }
}

// Only the document check expires on client navigation. A validated
// home → chat handoff must survive that particular transition.
export function onRouterTransitionStart() {
  cancelMemberCheck();
}
