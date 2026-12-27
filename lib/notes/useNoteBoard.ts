"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalSession } from "../authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext } from "../messageCacheLifecycle";
import { useMemberRealtime } from "../useMemberRealtime";
import type { NoteBoard } from "./model";
import { fetchNotes } from "./service";

type State = { owner: LocalSession; board?: NoteBoard; failed?: boolean };

// The caller supplies only a validated session. No board data is persisted.
export function useNoteBoard(session: LocalSession | null, chat = false) {
  const [state, setState] = useState<State>();
  const seq = useRef(0);
  const realtime = useMemberRealtime();
  const refresh = useCallback(async () => {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    const read = ++seq.current;
    try {
      const board = await fetchNotes(session, chat);
      if (read === seq.current && isMessageContextCurrent(context)) setState({ owner: session, board });
    } catch {
      if (read === seq.current && isMessageContextCurrent(context)) setState({ owner: session, failed: true });
    }
  }, [session, chat]);
  const current = state?.owner === session ? state : undefined;
  const topic = current?.board?.topic;
  useEffect(() => {
    if (!session) return;
    const cancelReads = () => { seq.current++; };
    const unwatch = watchMessageContext(captureMessageCacheContext(session), () => {
      cancelReads();
      setState(undefined);
    });
    const visible = () => { if (!document.hidden && navigator.onLine) void refresh(); };
    const onPush = (event: MessageEvent) => {
      if (event.data?.type === "family-chat:notes-changed" && event.data.familyId === session.family_id) visible();
    };
    navigator.serviceWorker?.addEventListener("message", onPush);
    const timer = setInterval(visible, chat ? 90_000 : 30_000);
    window.addEventListener("online", visible);
    window.addEventListener("pageshow", visible);
    document.addEventListener("visibilitychange", visible);
    let alive = true;
    queueMicrotask(() => { if (alive) void refresh(); });
    return () => {
      alive = false;
      cancelReads();
      unwatch();
      clearInterval(timer);
      navigator.serviceWorker?.removeEventListener("message", onPush);
      window.removeEventListener("online", visible);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [session, chat, refresh]);

  useEffect(() => {
    if (!topic || !session || !realtime) return;
    const sdk = realtime.getMemberRealtime();
    const sub = sdk.channel(`notes:${topic}:${chat ? "chat" : "board"}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "note_signals", filter: `topic=eq.${topic}` },
        () => { void refresh(); })
      .subscribe(status => { if (status === "SUBSCRIBED") void refresh(); });
    return () => { void sdk.removeChannel(sub); };
  }, [topic, session, chat, refresh, realtime]);
  return { board: current?.board, failed: current?.failed, refresh };
}
