"use client";

import { getSupabase } from "./supabaseClient";
import type { FamilyRole } from "@/types/family";
import { getOrCreateDeviceId, loadSession, subscribeSessionChanges, type LocalSession } from "./authLocal";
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

const RESTORE_TTL_MS = 2_500;
let recentRestore: { key: string; expiresAt: number; promise: Promise<RestoreSessionResult> } | null = null;
let sessionListenerRegistered = false;

export function clearRecentRestoreSession(): void {
  recentRestore = null;
}

function ensureSessionChangeListener(): void {
  if (sessionListenerRegistered || typeof window === "undefined") return;
  sessionListenerRegistered = true;
  subscribeSessionChanges(clearRecentRestoreSession);
}

export async function safeRestoreSession(
  memberId: string,
  memberToken: string,
): Promise<RestoreSessionResult> {
  ensureSessionChangeListener();
  const current = loadSession();
  const matchesStored = Boolean(
    current && current.member_id === memberId && current.member_token === memberToken,
  );
  if (!matchesStored) {
    clearRecentRestoreSession();
    try {
      const session = await validateMember(memberId, memberToken);
      return session ? { status: "valid", session } : { status: "expired" };
    } catch (error) {
      return { status: "recoverable_error", error };
    }
  }

  const key = `${memberId}:${memberToken}:${getOrCreateDeviceId()}`;
  const now = Date.now();
  if (recentRestore && recentRestore.key === key && recentRestore.expiresAt > now) {
    return recentRestore.promise;
  }

  const entry: { key: string; expiresAt: number; promise: Promise<RestoreSessionResult> } = {
    key,
    expiresAt: now + RESTORE_TTL_MS,
    promise: Promise.resolve({ status: "expired" }),
  };

  entry.promise = (async (): Promise<RestoreSessionResult> => {
    try {
      const session = await validateMember(memberId, memberToken);
      if (!session) {
        if (recentRestore === entry) clearRecentRestoreSession();
        return { status: "expired" };
      }
      const latest = loadSession();
      if (
        recentRestore === entry &&
        latest &&
        latest.member_id === memberId &&
        latest.member_token === memberToken
      ) {
        entry.expiresAt = Date.now() + RESTORE_TTL_MS;
      } else if (recentRestore === entry) {
        clearRecentRestoreSession();
      }
      return { status: "valid", session };
    } catch (error) {
      if (recentRestore === entry) clearRecentRestoreSession();
      return { status: "recoverable_error", error };
    }
  })();

  recentRestore = entry;
  return entry.promise;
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
