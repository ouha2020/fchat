"use client";

import { getOrCreateDeviceId } from "./authLocal";
import {
  isMessageContextCurrent, messageIdentityMatches, watchMessageContext, type MessageCacheContext,
} from "./messageCacheLifecycle";

const VISIT_MS = 2_500;

// An early document check and a home → chat handoff have separate owners.
// Share only their cancellation rules, never a validation result.
export function openMemberVisit(context: MessageCacheContext, onClose: () => void) {
  const device = getOrCreateDeviceId();
  const expires = performance.now() + VISIT_MS;
  const controller = new AbortController();
  const { signal } = controller;
  const close = () => controller.abort();
  for (const event of ["pagehide", "popstate", "offline"]) {
    window.addEventListener(event, close, { signal });
  }
  document.addEventListener("visibilitychange", close, { signal });
  const unwatch = watchMessageContext(context, close);
  const timer = setTimeout(close, VISIT_MS);
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    unwatch();
    onClose();
  }, { once: true });

  function matches(current: MessageCacheContext) {
    return !signal.aborted && !document.hidden && performance.now() < expires &&
      device === getOrCreateDeviceId() && !!context.version && context.version === current.version &&
      context.generation === current.generation && messageIdentityMatches(current.identity, context.identity) &&
      isMessageContextCurrent(context);
  }
  return { matches, close };
}
