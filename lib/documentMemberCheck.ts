"use client";

import { loadSession, type LocalSession } from "./authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  type MessageCacheContext } from "./messageCacheLifecycle";
import { requestMemberValidation, safeRestoreSession, type RestoreSessionResult } from "./memberRestore";
import { openMemberVisit } from "./memberVisit";
import { isSupabaseConfigured } from "./supabaseConfig";

type MemberPage = "/notes" | "/album" | "/me" | "/members" | "/settings";
export type EntryPath = "/" | "/chat" | "/schedule" | MemberPage;
type EntryCheck = {
  path: EntryPath;
  visit: ReturnType<typeof openMemberVisit>;
  result: Promise<RestoreSessionResult>;
};

let entry: EntryCheck | undefined;
let consumed = false;

// Bound to the first mount in this document only. A client navigation,
// backgrounding, session change or late hydration retires the early check.
export function beginMemberCheck(path: EntryPath): void {
  if (consumed || entry || location.pathname !== path ||
      document.visibilityState !== "visible" || !isSupabaseConfigured()) return;
  const local = loadSession();
  if (!local) return;
  const context = captureMessageCacheContext(local);
  if (!context.version || !isMessageContextCurrent(context)) return;
  const visit = openMemberVisit(context, () => { entry = undefined; });
  entry = { path, visit, result: requestMemberValidation(local.member_id, local.member_token) };
}

export function cancelMemberCheck() {
  entry?.visit.close();
}

export function restoreEntryMember(path: EntryPath, local: LocalSession, context: MessageCacheContext) {
  consumed = true;
  const check = entry;
  if (check) {
    const usable = path === check.path && location.pathname === path &&
      document.visibilityState === "visible" && check.visit.matches(context) &&
      messageIdentityMatches(local, context.identity);
    check.visit.close();
    if (usable) return check.result;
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
