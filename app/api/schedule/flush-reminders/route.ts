import { NextResponse } from "next/server";
import { requireCronRequest } from "@/lib/cronAuthServer";

import { flushDueScheduleReminders } from "@/lib/scheduleReminderServer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const authError = requireCronRequest(request, "schedule");
  if (authError) return authError;

  try {
    const result = await flushDueScheduleReminders();
    return NextResponse.json(result);
  } catch (error) {
    console.warn(
      "[schedule flush-reminders]",
      error instanceof Error ? error.message : "schedule_reminder_failed",
    );
    return NextResponse.json(
      { ok: false, error: "schedule_reminder_failed" },
      { status: 500 },
    );
  }
}
