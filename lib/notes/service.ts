"use client";
import type { LocalSession } from "../authLocal";
import { getSupabase } from "../supabaseClient";
import { assertMessageContext, captureMessageCacheContext } from "../messageCacheLifecycle";
import { savePayload, type NoteChange, type NoteBoard } from "./model";

const credentials = (s: LocalSession) => ({ p_member_id: s.member_id, p_member_token: s.member_token });
export async function fetchNotes(s: LocalSession, chat = false): Promise<NoteBoard> {
  const context = captureMessageCacheContext(s);
  assertMessageContext(context);
  const { data, error } = await getSupabase().rpc("list_note_board", { ...credentials(s), p_chat: chat });
  assertMessageContext(context);
  if (error) throw error;
  return data as NoteBoard;
}
export async function changeNote(s: LocalSession, change: NoteChange) {
  const context = captureMessageCacheContext(s);
  assertMessageContext(context);
  const { data, error } = await getSupabase().rpc("change_note", {
    ...credentials(s), // Old servers must reject mixed writes rather than silently discarding paragraphs.
    p_action: change.action==="save" && (change.data.blocks?.length || change.data.writeBlocks) ? "save_blocks" : change.action,
    p_data: change.action === "save" ? savePayload(change.data) : change.data,
  });
  assertMessageContext(context);
  if (error) throw error;
  const result = data as { id?: string; completed?: boolean; notify?: boolean; message?: string };
  if (result.notify && result.id) {
    // Delivery is best effort. The private outbox survives lost HTTP requests.
    void fetch("/api/notes/notify", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ memberId: s.member_id, memberToken: s.member_token, noteId: result.id }),
    }).catch(() => undefined);
  }
  return result;
}
