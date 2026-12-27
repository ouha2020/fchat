"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalSession } from "../authLocal";
import { isUuid } from "../security";
import type { ActivityRow, NoteBoard, NoteCursor, NotePage, NoteSummary } from "./model";
import { fetchNoteItem, fetchNotePage, type NotePageQuery } from "./service";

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
  const seq = useRef(0);
  const loading = useRef(false);
  const load = useCallback(async (before?: NoteCursor) => {
    if (!query || !nonce || loading.current) return;
    const request = ++seq.current;
    loading.current = true;
    set(old => ({ key, loading: true, failed: false, rows: before && old?.key === key ? old.rows : [], next: before ?? null }));
    try {
      const result = await fetchNotePage(session, query, before);
      if (request !== seq.current) return;
      set(old => old?.key === key ? { ...old, loading: false, next: result.next,
        rows: [...old.rows, ...result.rows as T[]] } : old);
    } catch {
      if (request === seq.current) set(old => old?.key === key ? { ...old, loading: false, failed: true } : old);
    } finally {
      if (request === seq.current) loading.current = false;
    }
  }, [session, key, nonce, query]);

  useEffect(() => {
    if (!query || !nonce) { set(undefined); return; }
    const timer = window.setTimeout(() => { void load(); }, query.view === "history" && query.search ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      seq.current++;
      loading.current = false;
    };
  }, [query, nonce, load]);
  const page = state?.key === key ? state : undefined;
  return { rows: page?.rows ?? [], loading: !!nonce && !!query && (!page || page.loading),
    failed: page?.failed, more: !!page?.next, loadMore: () => { void load(page?.next ?? undefined); } };
}

// Direct links and activity can refer to an older occurrence outside the current history page.
export function useNoteItem(session: LocalSession, board: NoteBoard, id: string | null) {
  const note = board.notes.find(n => n.id === id);
  const key = board.nonce && !note && isUuid(id) ? board.nonce + ":" + id : null;
  const [response, set] = useState<{ key: string; data?: Pick<NoteBoard, "notes" | "inbox"> }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!key || !id) { set(undefined); return; }
    let active = true;
    void fetchNoteItem(session, id).then(data => {
      if (active) set({ key, data });
    }).catch(() => { if (active) set({ key }); });
    return () => { active = false; };
  }, [session, key, id, attempt]);
  const match = response?.key === key ? response : undefined;
  return {
    note: note ?? match?.data?.notes.find(n => n.id === id),
    unread: (match?.data?.inbox ?? board.inbox).some(n => n.id === id && !n.read),
    loading: !!key && !match,
    failed: !!match && !match.data,
    retry: () => { set(undefined); retry(n => n + 1); },
  };
}
