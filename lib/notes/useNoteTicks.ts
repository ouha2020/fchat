"use client";

import { useEffect, useRef, useState } from "react";
import type { LocalSession } from "../authLocal";
import { captureMessageCacheContext, isMessageContextCurrent } from "../messageCacheLifecycle";
import { sameTickTarget, type Note, type NoteChange, type NoteItem } from "./model";
import { changeNote } from "./service";
import type { RefreshNotes } from "./useNoteBoard";

type Tick = { before: Note; original: NoteItem; checked: boolean };
type Queue = { note: Note; jobs: Tick[]; pending: Map<string, Tick> };
type Completed = { total: number; notify: boolean; undo: NoteChange };

export function useNoteTicks(session: LocalSession, refresh: RefreshNotes,
  completed: (event: Completed) => void, report: (conflict: boolean) => void) {
  const queues = useRef(new Map<string, Queue>());
  const [pending, setPending] = useState(new Map<string, ReadonlyMap<string, Tick>>());
  useEffect(() => {
    const active = queues.current;
    return () => { active.clear(); };
  }, [session]);

  function publish(id: string, queue: Queue) {
    const snapshot = new Map(queue.pending);
    setPending(previous => {
      const next = new Map(previous);
      if (snapshot.size) next.set(id, snapshot);
      else next.delete(id);
      return next;
    });
  }

  async function run(queue: Queue) {
    const { id } = queue.note;
    const context = captureMessageCacheContext(session);
    const active = () => queues.current.get(id) === queue && isMessageContextCurrent(context);
    try {
      while (active() && queue.jobs.length) {
        const settled: string[] = [];
        let completion: Completed | undefined;
        while (active() && queue.jobs.length) {
          const { before, original, checked } = queue.jobs.shift()!;
          settled.push(original.id);
          // The RPC locks the occurrence and still checks its revision. Only an unrelated
          // edit is safe to rebase, and only once. Never replay an ambiguous network failure.
          for (let attempt = 0; attempt < 2; attempt++) {
            if (!sameTickTarget(before, queue.note, original)) {
              report(true);
              break;
            }
            const data = { id, item: original.id, checked, revision: queue.note.revision };
            try {
              const result = await changeNote(session, { action: "tick", data });
              if (!active()) return;
              queue.note = { ...queue.note, revision: data.revision + 1,
                items: queue.note.items.map(i => i.id !== original.id ? i :
                  { ...i, by: checked ? session.member_id : undefined, at: undefined }) };
              completion = result.completed ? {
                total: queue.note.items.length, notify: !!result.notify,
                undo: { action: "tick", data: { ...data, checked: false, revision: queue.note.revision } },
              } : undefined;
              break;
            } catch (error) {
              if (!active()) return;
              const reason = (error as Error)?.message;
              if (reason !== "note_changed" || attempt !== 0) throw error;
              const fresh = (await refresh())?.notes.find(n => n.id === id);
              if (!active()) return;
              if (!fresh || fresh.archived || fresh.day !== before.day) throw error;
              queue.note = fresh;
            }
          }
        }
        if (!active()) return;
        // Refetch once for a burst, including any changes from other members.
        const fresh = (await refresh())?.notes.find(n => n.id === id);
        if (!active() || !fresh || fresh.archived || fresh.day !== queue.note.day) return;
        if (completion && fresh.completed_at && fresh.revision === queue.note.revision) completed(completion);
        queue.note = fresh;
        for (const item of settled) queue.pending.delete(item);
        publish(id, queue);
      }
    } catch (error) {
      if (active()) {
        report((error as Error)?.message?.startsWith("note_") ?? false);
        await refresh();
      }
    } finally {
      if (queues.current.get(id) === queue) {
        queues.current.delete(id);
        queue.pending.clear();
        publish(id, queue);
      }
    }
  }

  function tick(note: Note, original: NoteItem) {
    if (note.archived || (original.by && original.by !== session.member_id)) return;
    let queue = queues.current.get(note.id);
    const start = !queue;
    if (!queue) {
      queue = { note, jobs: [], pending: new Map() };
      queues.current.set(note.id, queue);
    }
    if (queue.pending.has(original.id)) return;
    const job = { before: note, original, checked: !original.by };
    queue.pending.set(original.id, job);
    queue.jobs.push(job);
    publish(note.id, queue);
    if (start) void run(queue);
  }

  return { pending, tick };
}
