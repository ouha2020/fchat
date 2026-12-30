import { NextResponse } from "next/server";

import { requireCronRequest } from "@/lib/cronAuthServer";
import { retryFailedPushNotifications } from "@/lib/pushMessageServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const authError = requireCronRequest(request, "push");
  if (authError) return authError;

  try {
    const result = await retryFailedPushNotifications();
    return NextResponse.json(result);
  } catch (error) {
    console.warn(
      "[push retry-failed]",
      error instanceof Error ? error.message : "push_retry_failed",
    );
    return NextResponse.json({ ok: false, error: "push_retry_failed" }, { status: 500 });
  }
}
