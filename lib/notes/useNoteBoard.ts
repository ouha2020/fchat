"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalSession } from "../authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext } from "../messageCacheLifecycle";
import { useMemberRealtime } from "../useMemberRealtime";
import type { NoteBoard } from "./model";
import { BoardReadError, fetchNotes } from "./service";

type State = { owner: LocalSession; board?: NoteBoard; failed?: boolean };
export type RefreshNotes = () => Promise<NoteBoard | undefined>;
type Read = (reason: "force" | "signal" | "resume") => ReturnType<RefreshNotes>;

// Keep drafts mounted only for a transient failure within the same validated session.
export function useNoteBoard(session: LocalSession | null, chat = false) {
  const [state, setState] = useState<State>();
  const realtime = useMemberRealtime();
  const current = state?.owner === session ? state : undefined;
  const topic = current?.board?.topic;
  const active = useRef<{ owner: LocalSession; read: Read } | null>(null);
  const refresh = useCallback<RefreshNotes>(() => {
    const reader = active.current;
    return reader && reader.owner === session ? reader.read("force") : Promise.resolve(undefined);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const owner = session;
    const context = captureMessageCacheContext(owner);
    let alive = true;
    let board: NoteBoard | undefined;
    let flight: ReturnType<RefreshNotes> | undefined;
    let next: "force" | "signal" | undefined;
    const valid = () => alive && isMessageContextCurrent(context);

    async function drain(reason: Parameters<Read>[0]): ReturnType<RefreshNotes> {
      let result: NoteBoard | undefined;
      do {
        next = undefined;
        result = undefined;
        try {
          // A nonce check closes the first-read / subscribe gap without re-sending the board.
          const value = await fetchNotes(owner, chat, reason === "signal" ? board : undefined);
          if (!valid()) return;
          board = result = value;
          setState({ owner, board });
        } catch (error) {
          if (!valid()) return;
          if (chat || !(error instanceof BoardReadError && error.temporary)) board = undefined;
          setState({ owner, board, failed: true });
        }
        if (next) reason = next;
      } while (next && valid());
      return result;
    }
    const read: Read = reason => {
      if (!valid()) return Promise.resolve(undefined);
      if (flight) {
        // Mutations and invalidations that arrived after the snapshot need a trailing read.
        if (reason === "force" || (reason === "signal" && !next)) next = reason;
        return flight;
      }
      flight = drain(reason).finally(() => { flight = undefined; });
      return flight;
    };
    active.current = { owner: session, read };
    const cancel = () => {
      alive = false;
      board = undefined;
      if (active.current?.read === read) active.current = null;
    };
    const unwatch = watchMessageContext(context, () => { cancel(); setState(undefined); });
    let resumeTimer: number | undefined;
    const visible = () => {
      window.clearTimeout(resumeTimer);
      if (!document.hidden && navigator.onLine) resumeTimer = window.setTimeout(() => { void read("resume"); }, 60);
    };
    const onPush = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === "family-chat:notes-changed" && data.familyId === session.family_id &&
          (!data.openedFromNotification || chat)) void read("signal");
    };
    navigator.serviceWorker?.addEventListener("message", onPush);
    const timer = setInterval(visible, chat ? 90_000 : 30_000);
    window.addEventListener("online", visible);
    window.addEventListener("pageshow", visible);
    document.addEventListener("visibilitychange", visible);
    queueMicrotask(() => { if (alive) void read("resume"); });
    return () => {
      cancel();
      unwatch();
      clearInterval(timer);
      window.clearTimeout(resumeTimer);
      navigator.serviceWorker?.removeEventListener("message", onPush);
      window.removeEventListener("online", visible);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [session, chat]);

  useEffect(() => {
    if (!topic || !session || !realtime) return;
    const reader = active.current;
    if (reader?.owner !== session) return;
    const sdk = realtime.getMemberRealtime();
    const sync = () => { void reader.read("signal"); };
    const sub = sdk.channel(`notes:${topic}:${chat ? "chat" : "board"}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "note_signals", filter: `topic=eq.${topic}` }, sync)
      .subscribe(status => { if (status === "SUBSCRIBED") sync(); });
    return () => { void sdk.removeChannel(sub); };
  }, [topic, session, chat, realtime]);
  return { board: current?.board, failed: current?.failed, refresh };
}
