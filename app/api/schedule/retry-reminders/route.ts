import { NextResponse } from "next/server";
import { requireCronRequest } from "@/lib/cronAuthServer";

import { retryFailedScheduleReminders } from "@/lib/scheduleReminderServer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const authError = requireCronRequest(request, "schedule");
  if (authError) return authError;

  try {
    const result = await retryFailedScheduleReminders();
    return NextResponse.json(result);
  } catch (error) {
    console.warn(
      "[schedule retry-reminders]",
      error instanceof Error ? error.message : "schedule_reminder_retry_failed",
    );
    return NextResponse.json(
      { ok: false, error: "schedule_reminder_retry_failed" },
      { status: 500 },
    );
  }
}
