"use client";
import type { LocalSession } from "../authLocal";
import { getSupabase } from "../supabaseClient";
import { assertMessageContext, captureMessageCacheContext, isMessageContextCurrent } from "../messageCacheLifecycle";
import { savePayload, type NoteChange, type NoteBoard, type NoteCursor, type NotePage, type NoteSummary, type ActivityRow } from "./model";

const credentials = (s: LocalSession) => ({ p_member_id: s.member_id, p_member_token: s.member_token });
type BoardQuery = { view: "board"; known?: string };
export type NotePageQuery =
  | { view: "history"; search: string; category: string | null; labels: string[] }
  | { view: "activity" };
type Query = BoardQuery | { view: "item"; id: string } | (NotePageQuery & { before?: NoteCursor });

// Only a missing overload may fall back. Never relax authorization on other RPC errors.
let legacyUntil = 0;
export class BoardReadError extends Error {
  constructor(readonly temporary: boolean) { super("note_read_failed"); }
}
async function read<T>(s: LocalSession, chat: boolean, query: Query): Promise<T> {
  const context = captureMessageCacheContext(s);
  assertMessageContext(context);
  const client = getSupabase();
  const args = { ...credentials(s), p_chat: chat };
  const legacy = query.view === "board" && Date.now() < legacyUntil;
  async function request(legacyRead: boolean) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      return await client.rpc("list_note_board", legacyRead ? args : { ...args, p_page: query })
        .abortSignal(controller.signal);
    } catch (error) {
      assertMessageContext(context);
      throw new BoardReadError(controller.signal.aborted || error instanceof TypeError);
    } finally {
      clearTimeout(timer);
    }
  }
  let response = await request(legacy);
  assertMessageContext(context);
  if (!legacy && query.view === "board" && response.error?.code === "PGRST202") {
    legacyUntil = Date.now() + 60_000;
    response = await request(true);
    assertMessageContext(context);
  }
  if (response.error || !response.data) {
    const status = response.status;
    throw new BoardReadError(response.error?.code !== "P0001" &&
      (status === 0 || status === 408 || status === 429 || status >= 500));
  }
  return response.data as T;
}

export async function fetchNotes(s: LocalSession, chat = false, previous?: NoteBoard): Promise<NoteBoard> {
  const data = await read<NoteBoard | { unchanged: true }>(s, chat, { view: "board", known: previous?.nonce });
  if ("unchanged" in data) {
    if (!previous?.nonce) throw new BoardReadError(false);
    return previous;
  }
  return data;
}

export function fetchNoteItem(s: LocalSession, id: string) {
  return read<Pick<NoteBoard, "notes" | "inbox">>(s, false, { view: "item", id });
}

export function fetchNotePage(s: LocalSession, query: NotePageQuery, before?: NoteCursor) {
  return read<NotePage<NoteSummary | ActivityRow>>(s, false, { ...query, before });
}
export class TickTransportError extends Error {}

// Only wake the existing private outbox. Its lease and current permissions
// decide whether there is still anything to send, including after an undo.
export function requestNoteNotification(s: LocalSession, noteId: string) {
  const context = captureMessageCacheContext(s);
  async function wake(retry: boolean) {
    if (!isMessageContextCurrent(context)) return;
    try {
      const response = await fetch("/api/notes/notify", {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ memberId: s.member_id, memberToken: s.member_token, noteId }),
      });
      if (response.ok || (response.status < 500 && response.status !== 408)) return;
    } catch { /* One brief retry on a broken connection. */ }
    if (retry && isMessageContextCurrent(context)) window.setTimeout(() => void wake(false), 1500);
  }
  void wake(true);
}

export async function changeNote(s: LocalSession, change: NoteChange) {
  const context = captureMessageCacheContext(s);
  assertMessageContext(context);
  const request = getSupabase().rpc("change_note", {
    ...credentials(s), // Old servers must reject mixed writes rather than silently discarding paragraphs.
    p_action: change.action==="save" && (change.data.blocks?.length || change.data.writeBlocks) ? "save_blocks" : change.action,
    p_data: change.action === "save" ? savePayload(change.data) : change.data,
  });
  const isTick = change.action === "tick";
  const controller = new AbortController();
  const timer = isTick ? setTimeout(() => controller.abort(), 20_000) : undefined;
  const { data, error, status } = await Promise.resolve(isTick ? request.abortSignal(controller.signal) : request)
    .catch(cause => {
      assertMessageContext(context);
      if (isTick && (controller.signal.aborted || cause instanceof TypeError)) throw new TickTransportError();
      throw cause;
    }).finally(() => clearTimeout(timer));
  assertMessageContext(context);
  if (isTick && (!data || error) && error?.code !== "P0001" &&
      (status === 0 || status === 408 || status === 429 || status >= 500)) throw new TickTransportError();
  if (error) throw error;
  // A tick can be followed by an already queued undo. Its owner decides when
  // the final authorized state is ready to wake the notification outbox.
  return data as { id?: string; completed?: boolean; notify?: boolean; message?: string };
}
