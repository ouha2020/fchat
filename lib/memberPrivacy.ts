"use client";

import type { LocalSession } from "./authLocal";
import { FAMILY_SAFETY_POLICY } from "./familySafety";
import { getSupabase } from "./supabaseClient";
import { getSupabaseAuth } from "./supabaseAuthClient";
import { assertMessageContext, captureMessageCacheContext } from "./messageCacheLifecycle";

export async function guardianInvite(session: LocalSession, nickname: string | null): Promise<string | null> {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  // This RPC needs the signed-in owner's JWT in addition to valid member credentials.
  const client = getSupabaseAuth();
  if (!(await client.auth.getSession()).data.session) throw new Error("owner_required");
  assertMessageContext(context);
  const { data, error } = await client.rpc("guardian_invite", {
    p_member_id: session.member_id, p_member_token: session.member_token,
    p_nickname: nickname, p_policy_version: FAMILY_SAFETY_POLICY, p_cancel: nickname === null,
  });
  assertMessageContext(context);
  if (error) {
    if (["nickname_taken", "owner_required", "join_disabled", "nickname_required"].includes(error.message)) {
      throw new Error(error.message);
    }
    throw new Error("consent_unavailable");
  }
  if (nickname === null) return null;
  if (typeof data !== "string" || !/^[A-Z2-9]{12}$/.test(data)) throw new Error("consent_unavailable");
  return data;
}

export async function memberPrivacy(session: LocalSession, action: "status" | "request_deletion" | "withdraw") {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const { data, error } = await getSupabase().rpc("member_privacy", {
    p_member_id: session.member_id, p_member_token: session.member_token, p_action: action,
  });
  assertMessageContext(context);
  if (error || !data || (action === "withdraw" ? data.withdrawn !== true :
    typeof data.pending !== "boolean" || typeof data.confirmMedia !== "boolean" ||
    (action === "request_deletion" && !data.pending))) throw new Error("consent_unavailable");
  return { pending: data.pending === true, confirmMedia: data.confirmMedia !== false };
}
