"use client";
import type { LocalSession } from "../authLocal";
import { assertMessageContext, captureMessageCacheContext, messageIdentityMatches } from "../messageCacheLifecycle";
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

// A list card and its detail sheet can be visible together. Share the authorized
// download only while a view holds it. No cached bytes survive the last view.
type Download = {
  context: ReturnType<typeof captureMessageCacheContext>;
  request: Promise<Blob>;
  abort: AbortController;
  users: number;
};
const downloads = new WeakMap<LocalSession, Map<string, Download>>();

export function acquireNoteFile(session: LocalSession, noteId: string, file: string) {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const files = downloads.get(session) ?? new Map<string, Download>();
  downloads.set(session, files);
  const key = noteId + "/" + file;
  let entry = files.get(key);
  if (!entry || !messageIdentityMatches(entry.context.identity, session) || entry.context.version !== context.version || entry.context.generation !== context.generation) {
    const abort = new AbortController();
    entry = { context, abort, users: 0, request: readNoteFile(session, noteId, file, abort.signal) };
    files.set(key, entry);
    const created = entry;
    void created.request.catch(() => { if (files.get(key) === created) files.delete(key); });
  }
  const download = entry;
  download.users++;
  let released = false;
  return {
    request: download.request,
    release() {
      if (released) return;
      released = true;
      if (--download.users !== 0) return;
      if (files.get(key) === download) files.delete(key);
      download.abort.abort();
    },
  };
}
