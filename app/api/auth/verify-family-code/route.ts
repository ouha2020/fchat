import { readJsonBody, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { NextRequest } from "next/server";

import {
  apiError,
  jsonError,
  jsonOk,
  requireAuthUser,
} from "@/lib/accountServer";
import { reserveCodeCheck } from "@/lib/familyCodeRateLimitServer";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { familyCodeSchema } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const originError = rejectMismatchedOrigin(req);
  if (originError) return originError;
  try {
    const { user } = await requireAuthUser(req);
    const body = (await readJsonBody(req)) as { familyCode?: unknown } | null;
    const parsed = familyCodeSchema.safeParse(body?.familyCode);
    if (!parsed.success) return jsonError("invalid_family_code");
    const familyCode = parsed.data;

    const sb = getSupabaseAdmin();
    const release = await reserveCodeCheck(sb, user.id);
    const { data: row, error } = await sb
      .from("pending_family_codes")
      .select("id,status,expires_at")
      .eq("user_id", user.id)
      .eq("family_code", familyCode)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      await release();
      throw error;
    }
    if (!row) return jsonError("invalid_family_code");
    await release();
    if (row.status === "used") return jsonError("family_code_used", 409);

    if (row.status === "expired" || new Date(row.expires_at).getTime() <= Date.now()) {
      await sb
        .from("pending_family_codes")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", row.id)
        .in("status", ["pending", "verified"]);
      return jsonError("family_code_expired", 409);
    }

    const { data: existingFamily, error: familyError } = await sb
      .from("families")
      .select("id")
      .eq("family_code", familyCode)
      .maybeSingle();
    if (familyError) throw familyError;
    if (existingFamily) return jsonError("family_code_used", 409);

    const now = new Date().toISOString();
    const { data: verified, error: updateError } = await sb
      .from("pending_family_codes")
      .update({
        status: "verified",
        verified_at: now,
        updated_at: now,
      })
      .eq("id", row.id)
      .eq("user_id", user.id)
      .in("status", ["pending", "verified"])
      .gt("expires_at", now)
      .select("id")
      .maybeSingle();
    if (updateError) throw updateError;
    if (!verified) return jsonError("invalid_family_code", 409);

    return jsonOk({ status: "verified" });
  } catch (error) {
    return apiError(error);
  }
}
