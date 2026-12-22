"use client";

import { getOrCreateDeviceId, loadSession, type LocalSession } from "./authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  watchMessageContext, type MessageCacheContext } from "./messageCacheLifecycle";
import { requestMemberValidation, safeRestoreSession, type RestoreSessionResult } from "./memberRestore";
import { isSupabaseConfigured } from "./supabaseConfig";

type MemberPage = "/album" | "/me" | "/members" | "/settings";
export type EntryPath = "/" | "/chat" | "/schedule" | MemberPage;
type EntryCheck = {
  path: EntryPath;
  device: string;
  context: MessageCacheContext;
  controller: AbortController;
  expires: number;
  result: Promise<RestoreSessionResult>;
};

let entry: EntryCheck | undefined;
let consumed = false;

// Bound to the first mount in this document only. A client navigation,
// backgrounding, session change or late hydration retires the early check.
export function beginMemberCheck(path: EntryPath, controller: AbortController): boolean {
  if (consumed || entry || controller.signal.aborted || location.pathname !== path ||
      document.visibilityState !== "visible" || !isSupabaseConfigured()) return false;
  const local = loadSession();
  if (!local) return false;
  const context = captureMessageCacheContext(local);
  if (!context.version || !isMessageContextCurrent(context)) return false;
  const device = getOrCreateDeviceId();
  const lifetime = 2500;
  const result = requestMemberValidation(local.member_id, local.member_token);
  entry = { path, device, context, controller, expires: performance.now() + lifetime, result };
  const retire = () => controller.abort();
  const unwatch = watchMessageContext(context, retire);
  const timer = setTimeout(retire, lifetime);
  controller.signal.addEventListener("abort", () => {
    entry = undefined;
    unwatch();
    clearTimeout(timer);
  }, { once: true });
  return true;
}

export function restoreEntryMember(path: EntryPath, local: LocalSession, context: MessageCacheContext) {
  consumed = true;
  const check = entry;
  check?.controller.abort();
  if (check && path === check.path && location.pathname === path && document.visibilityState === "visible" &&
      check.expires > performance.now() && check.device === getOrCreateDeviceId() &&
      check.context.version === context.version && check.context.generation === context.generation &&
      messageIdentityMatches(check.context.identity, local) && isMessageContextCurrent(check.context)) {
    return check.result;
  }
  // Other member pages have their own validation. Only the welcome and
  // chat routes participate in the one-way handoff.
  if (path !== "/" && path !== "/chat") return requestMemberValidation(local.member_id, local.member_token);
  return safeRestoreSession(local.member_id, local.member_token, path === "/chat" ? "chat" : undefined);
}

export async function validateMemberPage(path: MemberPage, local: LocalSession, context: MessageCacheContext) {
  const result = await restoreEntryMember(path, local, context);
  if (result.status === "recoverable_error") throw result.error;
  return result.status === "valid" ? result.session : null;
}
