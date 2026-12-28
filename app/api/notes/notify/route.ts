import { NextResponse } from "next/server";
import { readJsonBody, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { validateMemberCredentials } from "@/lib/memberAuthServer";
import { flushNotePush } from "@/lib/notes/pushServer";
import { isUuid } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const rejected = rejectMismatchedOrigin(request);
  if (rejected) return rejected;
  const body = await readJsonBody<Record<string, unknown>>(request).catch(() => null);
  if (!body || !isUuid(body.noteId)) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const actor = await validateMemberCredentials(body.memberId, body.memberToken);
    if (!actor) return NextResponse.json({ ok: false }, { status: 401 });
    const result = await flushNotePush({ actorId: actor.member_id, noteId: body.noteId });
    // Already claimed tasks must wait for the lease to expire before retrying.
    return NextResponse.json({ ok: true }, { status: result.retry ? 202 : 200 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
