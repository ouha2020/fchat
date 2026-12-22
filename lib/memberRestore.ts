"use client";

import { getSupabase } from "./supabaseClient";
import { getOrCreateDeviceId, loadSession, type LocalSession } from "./authLocal";
import {
  captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  watchMessageContext, type MessageCacheContext,
} from "@/lib/messageCacheLifecycle";
import { withTimeout } from "@/lib/timeout";
import type { beginRedirectRead, MessageSyncResult } from "./messageSync";

export type RestoreSessionResult =
  | { status: "valid"; session: LocalSession; firstPage?: Promise<MessageSyncResult | undefined> }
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
    family_code: row.family_code,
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
let handoff: (RestoreScope & {
  session: LocalSession; expires: number; clear: () => void;
  read?: ReturnType<typeof beginRedirectRead>;
}) | null = null;
const HANDOFF_MS = 2_500;

export function prepareChatHandoff(session: LocalSession, context: MessageCacheContext): void {
  handoff?.clear();
  if (document.hidden || !context.version || !isMessageContextCurrent(context) ||
      !messageIdentityMatches(session, context.identity)) return;
  const clear = () => {
    if (handoff?.clear !== clear) return;
    handoff.read?.cancel();
    handoff = null;
    unsubscribe();
    clearTimeout(timer);
    window.removeEventListener("pagehide", clear);
    window.removeEventListener("popstate", clear);
    window.removeEventListener("offline", clear);
    document.removeEventListener("visibilitychange", clear);
  };
  const unsubscribe = watchMessageContext(context, clear);
  const timer = setTimeout(clear, HANDOFF_MS);
  window.addEventListener("pagehide", clear);
  window.addEventListener("popstate", clear);
  window.addEventListener("offline", clear);
  document.addEventListener("visibilitychange", clear);
  handoff = { context, session, device: getOrCreateDeviceId(), expires: Date.now() + HANDOFF_MS, clear };
  // Only the immediate welcome → chat redirect can own this optional read.
  // A slow chunk must never initiate work for an expired or consumed visit.
  if (window.location?.pathname === "/" && navigator.onLine !== false) {
    void import("./messageSync").then(({ beginRedirectRead }) => {
      if (handoff?.clear !== clear || handoff.expires <= Date.now() || document.hidden ||
          handoff.device !== getOrCreateDeviceId() || navigator.onLine === false ||
          !["/", "/chat"].includes(window.location.pathname)) return;
      handoff.read = beginRedirectRead(session, context);
    }).catch(() => undefined);
  }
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
  const matches = (scope: RestoreScope) => !!context?.version && scope.device === device &&
    isMessageContextCurrent(scope.context) && scope.context.version === context.version;
  try {
    if (destination === "chat" && previous && !document.hidden && previous.expires > Date.now() && matches(previous)) {
      const firstPage = previous.read?.take().catch(() => undefined);
      return { status: "valid", session: previous.session, firstPage };
    }
  } finally {
    previous?.clear();
  }
  if (pending && matches(pending)) return pending.promise;

  const promise = requestMemberValidation(memberId, memberToken);
  if (context?.version) pending = { context, device, promise };
  try {
    return await promise;
  } finally {
    if (pending?.promise === promise) pending = null;
  }
}
