import { NextResponse } from "next/server";
import { ApiRequestError, badRequest, readJsonBody, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { validateMemberCredentials } from "@/lib/memberAuthServer";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { MAX_UPLOAD_BYTES, uploadAuthSchema, uuidSchema } from "@/lib/validation";
import { z } from "zod";

export const runtime = "nodejs";
const bucket = "note-media";
const formats = {
  jpg: "image/jpeg", png: "image/png", webp: "image/webp",
  webm: "audio/webm", m4a: "audio/mp4", ogg: "audio/ogg",
};
const read = uploadAuthSchema.extend({
  noteId: uuidSchema,
  file: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp|webm|m4a|ogg)$/),
});
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

async function detect(file: File): Promise<keyof typeof formats> {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const magic = String.fromCharCode(...b);
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return "jpg";
  if (magic.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (magic.startsWith("RIFF") && magic.slice(8,12) === "WEBP") return "webp";
  if (magic.startsWith("\x1a\x45\xdf\xa3")) return "webm";
  if (magic.slice(4,8) === "ftyp") return "m4a";
  if (magic.startsWith("OggS")) return "ogg";
  throw new ApiRequestError("invalid_note_file");
}

async function upload(request: Request) {
  const size = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_UPLOAD_BYTES + 8192) {
    throw new ApiRequestError("invalid_size", 413);
  }
  const form = await request.formData();
  const auth = uploadAuthSchema.parse({ memberId:form.get("memberId"), memberToken:form.get("memberToken") });
  const member = await validateMemberCredentials(auth.memberId,auth.memberToken);
  if (!member) throw new ApiRequestError("unauthorized",401);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || file.size > MAX_UPLOAD_BYTES) throw new ApiRequestError("invalid_size",413);
  const ext = await detect(file);
  const contentType = formats[ext];
  if (contentType !== file.type.split(";")[0].trim().toLowerCase()) throw new ApiRequestError("invalid_note_file");
  const name = crypto.randomUUID()+"."+ext;
  const path = [member.family_id,member.member_id,name].join("/");
  const { error } = await getSupabaseAdmin().storage.from(bucket).upload(path,file.slice(0,file.size,contentType),{ contentType,upsert:false });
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
