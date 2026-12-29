"use client";

import { getSupabase } from "./supabaseClient";
import { getOrCreateDeviceId, loadSession, type LocalSession } from "./authLocal";
import {
  captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  type MessageCacheContext,
} from "@/lib/messageCacheLifecycle";
import { openMemberVisit } from "./memberVisit";
import { withTimeout } from "@/lib/timeout";

export type RestoreSessionResult =
  | { status: "valid"; session: LocalSession }
  | { status: "expired" }
  | { status: "recoverable_error"; error: unknown };

export async function validateMember(
  memberId: string,
  memberToken: string,
): Promise<LocalSession | null> {
  const sb = getSupabase();
  const response = await withTimeout(
    Promise.resolve(sb.rpc("validate_member", {
      p_member_id: memberId,
      p_member_token: memberToken,
      p_device_id: getOrCreateDeviceId(),
    })),
    7000,
    "session_restore_timeout",
  );
  const { data, error } = response as { data: unknown; error: Error | null };
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  return {
    family_id: row.family_id,
    family_name: row.family_name,
    family_code: row.is_admin === true ? row.family_code : "",
    member_id: row.member_id,
    member_token: memberToken,
    device_id: row.device_id ?? getOrCreateDeviceId(),
    nickname: row.nickname,
    role: row.role,
    is_admin: row.is_admin,
  };
}

// The document bootstrap owns its own request. Never put it in the
// shared pending slot, where a later navigation could consume it.
export function requestMemberValidation(memberId: string, memberToken: string): Promise<RestoreSessionResult> {
  return validateMember(memberId, memberToken).then<RestoreSessionResult, RestoreSessionResult>(
    session => session ? { status: "valid", session } : { status: "expired" },
    error => ({ status: "recoverable_error", error }),
  );
}

// Across pages share only an outstanding check. The sole exception is the
// immediate, one-way handoff from the welcome page to chat after validation.
type RestoreScope = { context: MessageCacheContext; device: string };
let pending: (RestoreScope & { promise: Promise<RestoreSessionResult> }) | null = null;
type ChatHandoff = {
  session: LocalSession;
  visit: ReturnType<typeof openMemberVisit>;
};
let handoff: ChatHandoff | null = null;

export function prepareChatHandoff(session: LocalSession, context: MessageCacheContext): void {
  handoff?.visit.close();
  if (document.hidden || !context.version || !isMessageContextCurrent(context) ||
      !messageIdentityMatches(session, context.identity)) return;
  handoff = { session, visit: openMemberVisit(context, () => { handoff = null; }) };
}

export async function safeRestoreSession(
  memberId: string,
  memberToken: string,
  destination?: "chat",
): Promise<RestoreSessionResult> {
  const previous = handoff;
  const local = loadSession();
  const device = getOrCreateDeviceId();
  const context = local && local.member_id === memberId && local.member_token === memberToken
    ? captureMessageCacheContext(local) : null;
  if (previous) {
    const usable = destination === "chat" && context && previous.visit.matches(context);
    previous.visit.close();
    if (usable) return { status: "valid", session: previous.session };
  }
  if (pending && context?.version && pending.device === device &&
      pending.context.version === context.version && isMessageContextCurrent(pending.context)) {
    return pending.promise;
  }

  const promise = requestMemberValidation(memberId, memberToken);
  if (context?.version) pending = { context, device, promise };
  try {
    return await promise;
  } finally {
    if (pending?.promise === promise) pending = null;
  }
}
