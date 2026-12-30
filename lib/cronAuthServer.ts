import { NextResponse } from "next/server";
import { rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { matchesCronSecret } from "@/supabase/functions/_shared/cron-secret";

export function requireCronRequest(request: Request, job: "push" | "schedule") {
  const originError = rejectMismatchedOrigin(request);
  if (originError) return originError;

  const secret = job === "push" ? process.env.PUSH_FLUSH_SECRET
    : process.env.SCHEDULE_REMINDER_SECRET ?? process.env.CRON_SECRET;
  if (!secret) {
    const error = job === "push" ? "push_flush_not_configured" : "schedule_reminder_not_configured";
    return NextResponse.json({ ok: false, error }, { status: 503 });
  }
  if (!matchesCronSecret(request.headers.get("authorization"), "Bearer " + secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  return null;
}
