import { NextResponse } from "next/server";
import { ApiRequestError, badRequest, readJsonBody, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { MEDIA_FORMATS as formats, readMediaUpload } from "@/lib/mediaUploadServer";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { uploadAuthSchema, uuidSchema } from "@/lib/validation";
import { z } from "zod";

export const runtime = "nodejs";
const bucket = "note-media";
const read = uploadAuthSchema.extend({
  noteId: uuidSchema,
  file: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp|webm|m4a|ogg)$/),
});
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

async function upload(request: Request) {
  const { member, name, contentType, file } = await readMediaUpload(request, "note");
  const path = [member.family_id,member.member_id,name].join("/");
  const { error } = await getSupabaseAdmin().storage.from(bucket).upload(path, file, { contentType, upsert: false });
  if (error) throw new ApiRequestError("upload_failed",500);
  return NextResponse.json({ file:name },{headers});
}

export async function POST(request: Request) {
  const mismatch = rejectMismatchedOrigin(request);
  if (mismatch) return mismatch;
  try {
    if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) return await upload(request);
    const { memberId,memberToken,noteId,file } = read.parse(await readJsonBody(request));
    const sb = getSupabaseAdmin();
    const { data:path,error } = await sb.rpc("resolve_note_media", {
      p_member_id:memberId, p_member_token:memberToken, p_note_id:noteId, p_file:file,
    });
    if (error || typeof path !== "string" || !path.endsWith("/"+file)) throw new ApiRequestError("not_found",404);
    const stored = await sb.storage.from(bucket).download(path);
    if (stored.error || !stored.data) throw new ApiRequestError("not_found",404);
    const ext = file.split(".")[1] as keyof typeof formats;
    return new Response(stored.data,{ headers:{ ...headers, "Content-Type":formats[ext] } });
  } catch (error) {
    return badRequest(error,"note_media_failed");
  }
}
