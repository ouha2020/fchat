import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiRequestError } from "@/lib/apiSecurity";

// Match assert_join_rate_limit's rolling windows, but scope emailed codes to
// the authenticated account, independently of network-based member joins.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_PER_MINUTE = 5;
const MAX_PER_HOUR = 30;

export async function reserveCodeCheck(sb: SupabaseClient, userId: string) {
  const key = "verify:" + createHash("sha256").update(userId).digest("hex");
  const unavailable = new ApiRequestError("verification_unavailable", 503);
  const limited = new ApiRequestError("rate_limited", 429);

  async function counts() {
    const { data, error } = await sb.from("join_attempts")
      .select("created_at").eq("ip_hash", key).eq("success", false)
      .order("created_at", { ascending: false }).limit(MAX_PER_HOUR + 1);
    if (error || !data) throw unavailable;
    const now = Date.now();
    const ages = data.map(row => now - Date.parse(row.created_at));
    return {
      minute: ages.filter(age => age < MINUTE).length,
      hour: ages.filter(age => age < HOUR).length,
      stale: ages.some(age => age >= HOUR),
    };
  }

  const before = await counts();
  if (before.minute >= MAX_PER_MINUTE || before.hour >= MAX_PER_HOUR) throw limited;
  if (before.stale) {
    await sb.from("join_attempts").delete().eq("ip_hash", key)
      .lte("created_at", new Date(Date.now() - HOUR).toISOString());
  }

  // Reserve before reading any code, then recheck to include concurrent
  // requests on other server instances. Denied retries never extend a lock.
  const { data, error } = await sb.from("join_attempts")
    .insert({ ip_hash: key, success: false }).select("id").single();
  if (error || !data?.id) throw unavailable;
  const attemptId = data.id;
  async function release() {
    const { error } = await sb.from("join_attempts").delete().eq("ip_hash", key).eq("id", attemptId);
    if (error) throw unavailable;
  }
  const after = await counts();
  if (after.minute > MAX_PER_MINUTE || after.hour > MAX_PER_HOUR) {
    await release();
    throw limited;
  }
  return release;
}
