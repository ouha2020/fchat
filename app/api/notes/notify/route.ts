import { NextResponse } from "next/server";
import { readJsonBody, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { validateMemberCredentials } from "@/lib/memberAuthServer";
import { flushNotePush } from "@/lib/notes/pushServer";
import { isUuid } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const rejected = rejectMismatchedOrigin(request);
  if (rejected) return rejected;
  try {
    const { memberId, memberToken, noteId } = await readJsonBody<Record<string, unknown>>(request);
    if (!isUuid(noteId)) return NextResponse.json({ ok: false }, { status: 400 });
    const actor = await validateMemberCredentials(memberId, memberToken);
    if (!actor) return NextResponse.json({ ok: false }, { status: 401 });
    await flushNotePush({ actorId: actor.member_id, noteId });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
