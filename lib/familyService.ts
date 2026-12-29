"use client";

import { getSupabase } from "./supabaseClient";
import { FAMILY_SAFETY_POLICY, type JoinAge } from "./familySafety";
import type { FamilyRole } from "@/types/family";
import { getOrCreateDeviceId, type LocalSession } from "./authLocal";
import { familyCodeSchema, nicknameSchema, roleSchema } from "@/lib/validationClient";

export { prepareChatHandoff, safeRestoreSession, validateMember, type RestoreSessionResult } from "./memberRestore";

interface JoinFamilyInput {
  familyCode: string;
  nickname: string;
  role: FamilyRole;
  age: JoinAge;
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
  const { data, error } = await sb.rpc("join_family_with_consent", {
    p_age_band: input.age,
    p_policy_version: FAMILY_SAFETY_POLICY,
    p_family_code: parsed.familyCode,
    p_nickname: parsed.nickname,
    p_role: parsed.role,
    p_device_id: parsed.deviceId,
  });
  if (error || data?.error) {
    const reason = error?.message ?? data.error;
    const known = ["invalid_family_code", "guardian_code_invalid", "nickname_taken", "nickname_required",
      "invalid_role", "join_disabled", "rate_limited"];
    throw new Error(known.includes(reason) ? reason : "consent_unavailable");
  }
  const row = data;
  if (!row?.member_id || !row.member_token || row.is_admin !== false) throw new Error("join_family_failed");

  return {
    family_id: row.family_id,
    family_name: row.family_name,
    family_code: "",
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
    family_code: session.is_admin ? row.family_code as string : "",
    join_enabled: row.join_enabled as boolean,
  };
}
