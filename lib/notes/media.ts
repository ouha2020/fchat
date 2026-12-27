"use client";
import type { LocalSession } from "../authLocal";
import { assertMessageContext, captureMessageCacheContext } from "../messageCacheLifecycle";
import { MAX_UPLOAD_BYTES } from "../validationClient";

const endpoint = "/api/notes/media";
export async function uploadNoteFile(session: LocalSession, file: Blob) {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  if (!file.size || file.size > MAX_UPLOAD_BYTES) throw new Error("invalid_file");
  const data = new FormData();
  data.set("memberId", session.member_id);
  data.set("memberToken", session.member_token);
  data.set("file",file,"attachment");
  const response = await fetch(endpoint, { method:"POST",body:data,cache:"no-store" });
  if (!response.ok) throw new Error("upload_failed");
  const result = await response.json() as { file?:string };
  assertMessageContext(context);
  if (!result.file) throw new Error("upload_failed");
  return result.file;
}

export async function readNoteFile(session: LocalSession, noteId: string, file: string, signal: AbortSignal) {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const response = await fetch(endpoint, {
    method:"POST", cache:"no-store", signal, headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ memberId:session.member_id,memberToken:session.member_token,noteId,file }),
  });
  if (!response.ok) throw new Error("unavailable");
  const blob = await response.blob();
  assertMessageContext(context);
  return blob;
}
