import { readJsonBody, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { NextRequest } from "next/server";

import {
  apiError,
  jsonError,
  jsonOk,
  normalizeFamilyCode,
  requireAuthUser,
  rowToSession,
} from "@/lib/accountServer";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { FAMILY_SAFETY_POLICY } from "@/lib/familySafety";
import { isRegistrationAllowed } from "@/lib/registrationServer";
import { randomUUID } from "crypto";

export async function POST(req: NextRequest) {
  const originError = rejectMismatchedOrigin(req);
  if (originError) return originError;
  try {
    const { user, email } = await requireAuthUser(req);
    if (!isRegistrationAllowed(email)) throw new Error("registration_invite_required");
    const body = (await readJsonBody(req)) as {
      familyCode?: unknown;
      familyName?: unknown;
      nickname?: unknown;
      role?: unknown;
      deviceId?: unknown;
      adultConsent?: unknown;
    } | null;
    if (user.app_metadata?.adult_consent !== FAMILY_SAFETY_POLICY) {
      if (body?.adultConsent !== FAMILY_SAFETY_POLICY) return jsonError("consent_required", 403);
      // Legacy invited accounts have no registration receipt. Record the
      // confirmation in server-controlled metadata before allowing creation.
      const { error } = await getSupabaseAdmin().auth.admin.updateUserById(user.id, {
        app_metadata: { adult_consent: FAMILY_SAFETY_POLICY, adult_consent_at: new Date().toISOString() },
      });
      if (error) return jsonError("consent_unavailable", 503);
    }
    const compatibilityAdminPassword = `${randomUUID()}-${randomUUID()}`;

    const { data, error } = await getSupabaseAdmin().rpc(
      "create_family_with_verified_code",
      {
        p_user_id: user.id,
        p_email: email,
        p_family_code: normalizeFamilyCode(body?.familyCode),
        p_family_name: String(body?.familyName ?? ""),
        p_admin_password: compatibilityAdminPassword,
        p_nickname: String(body?.nickname ?? ""),
        p_role: String(body?.role ?? ""),
        p_device_id: String(body?.deviceId ?? ""),
      },
    );
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error("create_family_failed");
    return jsonOk({ session: rowToSession({ ...row, nickname: body?.nickname, role: body?.role }) });
  } catch (error) {
    return apiError(error);
  }
}
