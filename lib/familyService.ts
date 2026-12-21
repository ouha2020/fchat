"use client";

import { getSupabase } from "./supabaseClient";
import type { FamilyRole } from "@/types/family";
import { getOrCreateDeviceId, loadSession, type LocalSession } from "./authLocal";
import {
  captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  watchMessageContext, type MessageCacheContext,
} from "@/lib/messageCacheLifecycle";
import { familyCodeSchema, nicknameSchema, roleSchema } from "@/lib/validation";
import { withTimeout } from "@/lib/timeout";

interface JoinFamilyInput {
  familyCode: string;
  nickname: string;
  role: FamilyRole;
}

interface ResolveJoinFamilyStateInput {
  familyCode: string;
  nickname: string;
}

export type JoinFamilyState =
  | "can_join"
  | "rejoin_required"
  | "invalid_family_code"
  | "nickname_required"
  | "join_disabled"
  | "rate_limited";

export type RestoreSessionResult =
  | { status: "valid"; session: LocalSession }
  | { status: "expired" }
  | { status: "recoverable_error"; error: unknown };

export async function joinFamily(
  input: JoinFamilyInput,
): Promise<LocalSession> {
  const parsed = {
    familyCode: familyCodeSchema.parse(input.familyCode),
    nickname: nicknameSchema.parse(input.nickname),
    role: roleSchema.parse(input.role),
    deviceId: getOrCreateDeviceId(),
  };
  const sb = getSupabase();
  const { data, error } = await sb.rpc("join_family", {
    p_family_code: parsed.familyCode,
    p_nickname: parsed.nickname,
    p_role: parsed.role,
    p_device_id: parsed.deviceId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("join_family_failed");

  return {
    family_id: row.family_id,
    family_name: row.family_name,
    family_code: row.family_code ?? parsed.familyCode,
    member_id: row.member_id,
    member_token: row.member_token,
    device_id: parsed.deviceId,
    nickname: parsed.nickname,
    role: parsed.role,
    is_admin: row.is_admin,
  };
}

export async function resolveJoinFamilyState(
  input: ResolveJoinFamilyStateInput,
): Promise<JoinFamilyState> {
  const parsed = {
    familyCode: familyCodeSchema.parse(input.familyCode),
    nickname: nicknameSchema.parse(input.nickname),
  };
  const sb = getSupabase();
  const { data, error } = await sb.rpc("resolve_join_family_state", {
    p_family_code: parsed.familyCode,
    p_nickname: parsed.nickname,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return (row?.status ?? "invalid_family_code") as JoinFamilyState;
}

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

// Share only an outstanding check. The sole exception is the immediate,
// one-way handoff from the welcome page to chat after successful validation.
type RestoreScope = { context: MessageCacheContext; device: string };
let pending: (RestoreScope & { promise: Promise<RestoreSessionResult> }) | null = null;
let handoff: (RestoreScope & { session: LocalSession; expires: number; clear: () => void }) | null = null;
const HANDOFF_MS = 2_500;

export function prepareChatHandoff(session: LocalSession, context: MessageCacheContext): void {
  handoff?.clear();
  if (document.hidden || !context.version || !isMessageContextCurrent(context) ||
      !messageIdentityMatches(session, context.identity)) return;
  const clear = () => {
    if (handoff?.clear !== clear) return;
    handoff = null;
    unsubscribe();
    clearTimeout(timer);
    window.removeEventListener("pagehide", clear);
    document.removeEventListener("visibilitychange", clear);
  };
  const unsubscribe = watchMessageContext(context, clear);
  const timer = setTimeout(clear, HANDOFF_MS);
  window.addEventListener("pagehide", clear);
  document.addEventListener("visibilitychange", clear);
  handoff = { context, session, device: getOrCreateDeviceId(), expires: Date.now() + HANDOFF_MS, clear };
}

export async function safeRestoreSession(
  memberId: string,
  memberToken: string,
  destination?: "chat",
): Promise<RestoreSessionResult> {
  const previous = handoff;
  previous?.clear();
  const local = loadSession();
  const device = getOrCreateDeviceId();
  const context = local && local.member_id === memberId && local.member_token === memberToken
    ? captureMessageCacheContext(local) : null;
  const matches = (scope: RestoreScope) => !!context?.version && scope.device === device &&
    isMessageContextCurrent(scope.context) && scope.context.version === context.version;
  if (destination === "chat" && previous && previous.expires > Date.now() && matches(previous)) {
    return { status: "valid", session: previous.session };
  }
  if (pending && matches(pending)) return pending.promise;

  const promise = validateMember(memberId, memberToken).then<RestoreSessionResult, RestoreSessionResult>(
    session => session ? { status: "valid", session } : { status: "expired" },
    error => ({ status: "recoverable_error", error }),
  );
  if (context?.version) pending = { context, device, promise };
  try {
    return await promise;
  } finally {
    if (pending?.promise === promise) pending = null;
  }
}

export async function fetchFamilySettings(session: LocalSession) {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("get_family_settings_for_member", {
    p_member_id: session.member_id,
    p_member_token: session.member_token,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return {
    id: row.family_id as string,
    name: row.family_name as string,
    family_code: row.family_code as string,
    join_enabled: row.join_enabled as boolean,
  };
}
