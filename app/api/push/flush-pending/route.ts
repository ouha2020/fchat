import { flushNotePush } from "@/lib/notes/pushServer";
import { NextResponse } from "next/server";

import { rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { flushPendingPushNotifications } from "@/lib/pushMessageServer";
import { settlePushFlush } from "@/supabase/functions/_shared/note-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const originError = rejectMismatchedOrigin(request);
  if (originError) return originError;

  const authError = requireFlushSecret(request);
  if (authError) return authError;

  const { body, status } = await settlePushFlush(flushPendingPushNotifications(), flushNotePush());
  if (!body.notes.ok) console.warn("[push flush-pending] notes", body.notes);
  if (status === 500) console.warn("[push flush-pending] push_flush_failed");
  return NextResponse.json(body, { status });
}

function requireFlushSecret(request: Request): NextResponse | null {
  const secret = process.env.PUSH_FLUSH_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "push_flush_not_configured" }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  return null;
}
