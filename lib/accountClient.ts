"use client";

import type { LocalSession } from "@/lib/authLocal";
import { getOrCreateDeviceId } from "@/lib/authLocal";
import { FAMILY_SAFETY_POLICY } from "@/lib/familySafety";
import type { FamilyRole } from "@/types/family";

// A route prefetch or a public family-code lookup does not need the account
// SDK. Load the existing, persistent Auth client on the first account action.
async function accountAuth() {
  const { getSupabaseAuth } = await import("@/lib/supabaseAuthClient");
  return getSupabaseAuth().auth;
}

export async function getAccountSession() {
  return (await accountAuth()).getSession();
}

export type FamilyCodeStatus =
  | "has_family"
  | "sent"
  | "pending"
  | "verified"
  | "expired";

interface FamilyCodeResponse {
  status: FamilyCodeStatus;
  session?: LocalSession;
}

export interface CreateVerifiedFamilyInput {
  familyCode: string;
  familyName: string;
  nickname: string;
  role: FamilyRole;
  adultConsent?: typeof FAMILY_SAFETY_POLICY;
}

export async function registerAccount(email: string, password: string, adultConsent: typeof FAMILY_SAFETY_POLICY): Promise<void> {
  await postPublic("/api/auth/register", { email, password, adultConsent });
}

export async function signInAccount(email: string, password: string): Promise<void> {
  const auth = await accountAuth();
  const { error } = await auth.signInWithPassword({
    email,
    password,
  });
  if (error) throw new Error(mapAuthError(error.message));
}

export async function resetPasswordEmail(email: string): Promise<void> {
  const redirectTo =
    typeof window === "undefined"
      ? undefined
      : `${window.location.origin}/reset-password`;
  const auth = await accountAuth();
  const { error } = await auth.resetPasswordForEmail(email, {
    redirectTo,
  });
  if (error?.status === 429 || error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    throw new Error("rate_limited");
  }
  if (error) throw new Error(mapAuthError(error.message));
}

export async function resendExistingFamilyCode(email: string): Promise<void> {
  await postPublic("/api/auth/resend-existing-family-code", { email });
}

export async function updateAccountPassword(password: string): Promise<void> {
  await updatePasswordWithAuth(await accountAuth(), password);
}

export async function updatePasswordWithAuth(auth: Awaited<ReturnType<typeof accountAuth>>, password: string) {
  const { error } = await auth.updateUser({ password });
  if (error) throw new Error(mapAuthError(error.message));
}

export async function ensureFamilyCode(resend = false): Promise<FamilyCodeResponse> {
  return postAuthed("/api/auth/family-code", {
    resend,
    deviceId: getOrCreateDeviceId(),
  });
}

export async function verifyFamilyCode(familyCode: string): Promise<void> {
  await postAuthed("/api/auth/verify-family-code", { familyCode });
}

export async function createFamilyWithVerifiedCode(
  input: CreateVerifiedFamilyInput,
): Promise<LocalSession> {
  const response = await postAuthed("/api/auth/create-family", {
    ...input,
    deviceId: getOrCreateDeviceId(),
  });
  return response.session as LocalSession;
}

export async function rejoinFamilyMemberWithAccount(
  familyCode: string,
  nickname: string,
): Promise<LocalSession> {
  const response = await postAuthed("/api/auth/owner-admin", {
    action: "rejoin_member",
    familyCode,
    nickname,
    deviceId: getOrCreateDeviceId(),
  });
  return response.session as LocalSession;
}

export async function updateFamilyNameWithAccount(
  session: LocalSession,
  newName: string,
): Promise<void> {
  await postAuthed("/api/auth/owner-admin", {
    action: "update_family_name",
    memberId: session.member_id,
    memberToken: session.member_token,
    newName,
  });
}

export async function resetFamilyCodeWithAccount(
  session: LocalSession,
): Promise<string> {
  const response = await postAuthed("/api/auth/owner-admin", {
    action: "reset_family_code",
    memberId: session.member_id,
    memberToken: session.member_token,
  });
  return response.familyCode as string;
}

export async function setJoinEnabledWithAccount(
  session: LocalSession,
  joinEnabled: boolean,
): Promise<void> {
  await postAuthed("/api/auth/owner-admin", {
    action: "set_join_enabled",
    memberId: session.member_id,
    memberToken: session.member_token,
    joinEnabled,
  });
}

export async function removeMemberWithAccount(
  session: LocalSession,
  targetMemberId: string,
): Promise<void> {
  await postAuthed("/api/auth/owner-admin", {
    action: "remove_member",
    memberId: session.member_id,
    memberToken: session.member_token,
    targetMemberId,
  });
}

async function postAuthed(path: string, body: unknown): Promise<any> {
  const { data, error } = await getAccountSession();
  if (error) throw new Error(mapAuthError(error.message));
  const token = data.session?.access_token;
  if (!token) throw new Error("unauthorized");

  const res = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  return parseApiResponse(res);
}

async function postPublic(path: string, body: unknown): Promise<any> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return parseApiResponse(res);
}

async function parseApiResponse(res: Response): Promise<any> {
  const payload = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (res.status === 429) throw new Error("rate_limited");
  if (!res.ok) {
    // Error codes pass through untranslated; render with humanizeError so
    // the message follows the viewer's language.
    throw new Error(payload?.error ?? "auth_network_error");
  }
  return payload ?? {};
}

function mapAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login") || lower.includes("invalid credentials")) {
    return "invalid_credentials";
  }
  if (lower.includes("already") && lower.includes("registered")) {
    return "email_registered";
  }
  if (lower.includes("password")) return "password_requirement";
  return "auth_network_error";
}
