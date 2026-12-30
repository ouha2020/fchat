import { flushNotePush } from "@/lib/notes/pushServer";
import { NextResponse } from "next/server";

import { requireCronRequest } from "@/lib/cronAuthServer";
import { flushPendingPushNotifications } from "@/lib/pushMessageServer";
import { settlePushFlush } from "@/supabase/functions/_shared/note-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const authError = requireCronRequest(request, "push");
  if (authError) return authError;

  const { body, status } = await settlePushFlush(flushPendingPushNotifications(), flushNotePush());
  if (!body.notes.ok) console.warn("[push flush-pending] notes", body.notes);
  if (status === 500) console.warn("[push flush-pending] push_flush_failed");
  return NextResponse.json(body, { status });
}
