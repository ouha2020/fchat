"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalSession } from "../authLocal";
import { isUuid } from "../security";
import type { ActivityRow, NoteBoard, NoteCursor, NotePage, NoteSummary } from "./model";
import { BoardReadError, fetchNoteItem, fetchNotePage, type NotePageQuery } from "./service";

type PageRow = ActivityRow | NoteSummary;
type Pages<T extends PageRow> = NotePage<T> & {
  key: string;
  loading: boolean;
  failed: boolean;
};

// The caller supplies stable queries. A different nonce invalidates every previously loaded page.
export function useNotePages<T extends PageRow>(session: LocalSession, nonce: string | undefined, query?: NotePageQuery) {
  const key = JSON.stringify([nonce, query]);
  const [state, set] = useState<Pages<T>>();
  const flight = useRef<symbol | null>(null);
  const load = useCallback(async (before?: NoteCursor) => {
    if (!query || !nonce || flight.current) return;
    const request = Symbol();
    flight.current = request;
    set(old => ({ key, loading: true, failed: false, rows: before && old?.key === key ? old.rows : [], next: before ?? null }));
    try {
      const result = await fetchNotePage(session, query, before);
      if (request !== flight.current) return;
      set(old => old?.key === key ? { ...old, loading: false, next: result.next,
        rows: [...old.rows, ...result.rows as T[]] } : old);
    } catch {
      if (request === flight.current) set(old => old?.key === key ? { ...old, loading: false, failed: true } : old);
    } finally {
      if (request === flight.current) flight.current = null;
    }
  }, [session, key, nonce, query]);

  useEffect(() => {
    if (!query || !nonce) { set(undefined); return; }
    const timer = window.setTimeout(() => { void load(); }, query.view === "history" && query.search ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      flight.current = null;
    };
  }, [query, nonce, load]);
  const page = state?.key === key ? state : undefined;
  return { rows: page?.rows ?? [], loading: !!nonce && !!query && (!page || page.loading),
    failed: page?.failed, more: !!page?.next, loadMore: () => { void load(page?.next ?? undefined); } };
}

// Direct links and activity can refer to an older occurrence outside the current history page.
export function useNoteItem(session: LocalSession, board: NoteBoard, id: string | null,
  receipt?: { id: string; from: string }) {
  const note = board.notes.find(n => n.id === id);
  const key = board.nonce && !note && isUuid(id) ? board.nonce + ":" + id : null;
  const [response, set] = useState<{
    owner: LocalSession; id: string; key: string; topic?: string; unread?: number; history?: number;
    data?: Pick<NoteBoard, "notes" | "inbox">; temporary?: boolean;
  }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!key || !id) { set(undefined); return; }
    let active = true;
    void fetchNoteItem(session, id).then(data => {
      if (active) set({ owner: session, id, key, data, topic: board.topic,
        unread: board.unread_count, history: board.history_count });
    }).catch(error => {
      if (active) set({ owner: session, id, key, temporary: error instanceof BoardReadError && error.temporary });
    });
    return () => { active = false; };
  }, [session, key, id, attempt, board.topic, board.unread_count, board.history_count]);
  const previous = response?.owner === session && response.id === id && key ? response : undefined;
  const match = previous?.key === key ? previous : undefined;
  // Retain only the exact already-open, authorized unread occurrence during
  // its own read. Always re-fetch above, including on an early realtime signal.
  const reading = !match && receipt && receipt.id === id && previous && previous.key === receipt.from + ":" + id &&
    previous.topic === board.topic && board.history_count !== undefined && previous.history === board.history_count &&
    board.unread_count !== undefined && previous.unread === board.unread_count + 1 &&
    previous.data?.inbox.some(n => n.id === id && !n.read) &&
    previous.data.notes.some(n => n.id === id && n.archived);
  return {
    note: note ?? (reading ? previous : match)?.data?.notes.find(n => n.id === id),
    unread: (match?.data?.inbox ?? board.inbox).some(n => n.id === id && !n.read),
    loading: !!key && !match && !reading,
    failed: !!match && !match.data,
    temporary: match?.temporary,
    retry: () => { set(undefined); retry(n => n + 1); },
  };
}
