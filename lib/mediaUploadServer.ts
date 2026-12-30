import { NextResponse } from "next/server";
import { ApiRequestError, badRequest, readBoundedBytes, rejectMismatchedOrigin } from "@/lib/apiSecurity";
import { validateMemberCredentials } from "@/lib/memberAuthServer";
import { createStorageMediaRef } from "@/lib/mediaRefs";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { MAX_UPLOAD_BYTES, uploadAuthSchema } from "@/lib/validation";

export const MEDIA_FORMATS = {
  jpg: "image/jpeg", png: "image/png", webp: "image/webp",
  webm: "audio/webm", m4a: "audio/mp4", ogg: "audio/ogg",
} as const;

type UploadKind = "image" | "audio" | "avatar" | "note";

async function detect(file: File): Promise<keyof typeof MEDIA_FORMATS | null> {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  if (header.startsWith("\xff\xd8\xff")) return "jpg";
  if (header.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (header.startsWith("RIFF") && header.slice(8, 12) === "WEBP") return "webp";
  if (header.startsWith("\x1a\x45\xdf\xa3")) return "webm";
  if (header.slice(4, 8) === "ftyp") return "m4a";
  if (header.startsWith("OggS")) return "ogg";
  return null;
}

export async function readMediaUpload(request: Request, kind: UploadKind) {
  const type = request.headers.get("content-type") ?? "";
  if (type.split(";")[0].trim().toLowerCase() !== "multipart/form-data") {
    throw new ApiRequestError("invalid_content_type", 415);
  }
  const category = kind === "audio" ? "audio" : "image";
  const sizeError = kind === "note" ? "invalid_size" : category + "_too_large";
  const rawLength = request.headers.get("content-length") ?? "";
  const length = Number(rawLength);
  if (!/^[1-9]\d*$/.test(rawLength) || !Number.isSafeInteger(length) || length > MAX_UPLOAD_BYTES + 8192) {
    throw new ApiRequestError(sizeError, 413);
  }

  // Bound the real bytes before the multipart parser buffers the upload.
  const bytes = await readBoundedBytes(request, length, sizeError);
  if (bytes.byteLength !== length) throw new ApiRequestError(sizeError, 413);
  const form = await new Response(bytes, { headers: { "content-type": type } }).formData();
  const auth = uploadAuthSchema.parse({ memberId: form.get("memberId"), memberToken: form.get("memberToken") });
  const member = await validateMemberCredentials(auth.memberId, auth.memberToken);
  if (!member) throw new ApiRequestError("unauthorized", 401);
  const file = form.get("file");
  if (!(file instanceof File)) throw new ApiRequestError("invalid_file");
  if (!file.size || file.size > MAX_UPLOAD_BYTES) throw new ApiRequestError(sizeError, 413);
  const ext = await detect(file);
  const declared = file.type.split(";")[0].trim().toLowerCase();
  if (!ext || MEDIA_FORMATS[ext] !== declared || (kind !== "note" && !declared.startsWith(category + "/"))) {
    throw new ApiRequestError(kind === "note" ? "invalid_note_file" : "invalid_" + category + "_type");
  }
  const contentType = MEDIA_FORMATS[ext];
  return { member, contentType, file: file.slice(0, file.size, contentType), name: crypto.randomUUID() + "." + ext };
}

export async function uploadChatMedia(request: Request, kind: Exclude<UploadKind, "note">) {
  const mismatch = rejectMismatchedOrigin(request);
  if (mismatch) return mismatch;
  const failure = kind === "avatar" ? "avatar_upload_failed" : "upload_failed";
  try {
    const { member, name, contentType, file } = await readMediaUpload(request, kind);
    const bucket = kind === "audio" ? "chat-audios" : "chat-images";
    const folder = kind === "avatar" ? "avatars/" + member.family_id + "/" + member.member_id : "family/" + member.family_id;
    const path = folder + "/" + name;
    const { error } = await getSupabaseAdmin().storage.from(bucket).upload(path, file, { contentType, upsert: false });
    if (error) throw new ApiRequestError(failure, 500);
    const ref = createStorageMediaRef(bucket, path);
    return NextResponse.json({ url: ref, ref });
  } catch (error) {
    return badRequest(error, failure);
  }
}
