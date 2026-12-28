"use client";

import { useEffect, useState } from "react";
import type { LocalSession } from "../authLocal";
import { captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches, watchMessageContext } from "../messageCacheLifecycle";
import { confirmedTickStamp, done, sameTickTarget, type Note, type NoteItem } from "./model";
import { BoardReadError, changeNote, fetchNotes, requestNoteNotification, TickTransportError } from "./service";
import type { RefreshNotes } from "./useNoteBoard";

export type PendingTick = { original: NoteItem; checked: boolean; phase: "sending" | "saved" | "retry" };
type Job = PendingTick & { awaitingStamp?: boolean };
type Snapshot = Map<string, ReadonlyMap<string, PendingTick>>;
type Queue = {
  source: Pick<Note, "id" | "day" | "author_id">;
  note: Note;
  jobs: string[];
  items: Map<string, Job>;
  uncertain?: { item: string; revision: number };
  completion?: { item: string; revision: number; notify?: boolean };
  running: boolean;
  resume?: boolean;
};
export type TickCompletion = {
  total: number;
  notify: boolean;
  undo: { source: Queue["source"]; original: NoteItem };
};
type View = {
  refresh: RefreshNotes;
  publish: (state: Snapshot) => void;
  completed: (event: TickCompletion) => void;
  conflict: () => void;
};

// A route change detaches the UI only. The identity watcher owns the lifetime of
// the requests, including a response that arrives after the user returned to chat.
let worker: ReturnType<typeof createWorker> | undefined;

function createWorker(session: LocalSession) {
  const context = captureMessageCacheContext(session);
  const queues = new Map<string, Queue>();
  let view: View | undefined;
  let stopped = false;
  const valid = () => !stopped && isMessageContextCurrent(context);
  const active = (queue: Queue) => queues.get(queue.source.id) === queue && valid();
  const unwatch = watchMessageContext(context, dispose);

  function guard(event: BeforeUnloadEvent) {
    if (!valid() || !Array.from(queues.values()).some(queue => queue.items.size)) return;
    event.preventDefault();
    event.returnValue = true;
  }

  function dispose() {
    stopped = true;
    if (worker?.context === context) worker = undefined;
    queues.clear();
    unwatch();
    window.removeEventListener("online", retry);
    window.removeEventListener("beforeunload", guard);
    view?.publish(new Map());
    view = undefined;
  }

  function publish() {
    if (!valid()) return;
    view?.publish(new Map(Array.from(queues, ([id, queue]) => [id, new Map(queue.items)])));
    if (!queues.size) {
      window.removeEventListener("beforeunload", guard);
      if (!view) dispose();
    }
  }

  function occurrence(queue: Queue, notes: Note[]) {
    const { id, day, author_id } = queue.source;
    return notes.find(n => n.id === id && !n.archived && n.day === day && n.author_id === author_id && n.kind === "list");
  }

  function prune(notes: Note[]) {
    for (const [id, queue] of queues) {
      const fresh = occurrence(queue, notes);
      if (fresh) {
        // A successful final write may be followed by a failed board read.
        // A later manual refresh or foreground sync can finish it without a write.
        if (!queue.running && !queue.items.size && queue.completion && fresh.revision >= queue.completion.revision) {
          finish(queue, fresh);
          queues.delete(id);
          publish();
        }
        continue;
      }
      queues.delete(id);
      view?.conflict();
      publish();
    }
  }

  // Only settle the *last* intent, including after a lost response. An
  // intermediate 5/5 must never wake the outbox ahead of a queued reversal.
  function finish(queue: Queue, fresh: Note) {
    const completion = queue.completion;
    if (!completion || queue.jobs.length || queue.items.size || !active(queue)) return;
    queue.completion = undefined;
    if (fresh.revision !== completion.revision || !fresh.completed_at || !done(fresh)) return;
    const original = fresh.items.find(row => row.id === completion.item);
    if (!original || original.by !== session.member_id || original.at !== fresh.completed_at) return;
    const shared = fresh.author_id !== session.member_id || fresh.audience === null ||
      fresh.audience.some(id => id !== session.member_id);
    // A recovered write has no notify flag. Only the server knows whether
    // any eligible, unread recipient leases remain.
    const eligible = shared && fresh.notify;
    if (eligible && completion.notify !== false) requestNoteNotification(session, fresh.id);
    view?.completed({ total: fresh.items.length, notify: eligible && completion.notify === true,
      undo: { source: queue.source, original } });
  }

  // Only one write per occurrence can be in flight. A lost HTTP response
  // is not evidence that the write failed, or that it completed the list.
  function recoverWrite(queue: Queue, fresh: Note) {
    const sent = queue.uncertain;
    queue.uncertain = undefined;
    if (!sent || fresh.revision !== sent.revision + 1) return;
    const job = queue.items.get(sent.item);
    const actual = fresh.items.find(row => row.id === sent.item);
    if (!job || !actual || actual.text !== job.original.text ||
        (job.checked ? actual.by !== session.member_id : !!actual.by)) return;
    // change_note stamps the final item and the occurrence in the same transaction.
    if (job.checked && !job.original.by && fresh.completed_at && actual.at === fresh.completed_at && done(fresh)) {
      queue.completion = { item: sent.item, revision: fresh.revision };
    }
  }

  async function reconcile(queue: Queue) {
    // An attached refresh can be cancelled by navigation. A detached worker
    // still needs an authorized snapshot before it can resolve a lost reply.
    const attached = view;
    const local = await attached?.refresh();
    if (!active(queue)) return false;
    if (!local && attached && view === attached) throw new BoardReadError(true);
    const board = local ?? await fetchNotes(session);
    if (!active(queue)) return false;
    const fresh = occurrence(queue, board.notes);
    if (!fresh) {
      view?.conflict();
      queues.delete(queue.source.id);
      return false;
    }
    recoverWrite(queue, fresh);
    let rebound = false;
    for (const [item, job] of queue.items) {
      if (job.phase === "saved") {
        queue.items.delete(item);
      } else if (job.awaitingStamp) {
        const original = confirmedTickStamp(queue.note, fresh, job.original, session.member_id) ?? job.original;
        queue.items.set(item, { ...job, original, awaitingStamp: false });
        rebound = true;
      }
    }
    queue.note = fresh;
    if (rebound) publish();
    return true;
  }

  function canApply(queue: Queue, { original, checked }: PendingTick) {
    if (sameTickTarget(queue.source, queue.note, original)) return true;
    const actual = queue.note.items.find(row => row.id === original.id);
    // A lost response may already have applied this exact desired state.
    if (!actual || actual.text !== original.text ||
        (checked ? actual.by !== session.member_id : !!actual.by)) view?.conflict();
    queue.items.delete(original.id);
    return false;
  }

  async function drain(queue: Queue, checkFirst = false) {
    if (queue.running || !active(queue)) return;
    queue.running = true;
    const id = queue.note.id;
    let refreshed = checkFirst;
    try {
      if (checkFirst && !await reconcile(queue)) return;
      while (queue.jobs.length && active(queue)) {
        const item = queue.jobs[0];
        for (let attempt = 0; attempt < 2; attempt++) {
          const job = queue.items.get(item)!;
          if (!canApply(queue, job)) break;
          const { checked } = job;
          const data = { id, item, checked, revision: queue.note.revision };
          try {
            const result = await changeNote(session, { action: "tick", data });
            if (!active(queue)) return;
            refreshed = false;
            queue.note = { ...queue.note, revision: data.revision + 1,
              items: queue.note.items.map(i => i.id !== item ? i :
                { ...i, by: checked ? session.member_id : undefined, at: undefined }) };
            queue.items.set(item, { ...job, phase: "saved" });
            queue.completion = result.completed ? { item, revision: queue.note.revision, notify: !!result.notify } : undefined;
            break;
          } catch (error) {
            if (!active(queue)) return;
            const transient = error instanceof TickTransportError;
            if (transient) queue.uncertain = { item, revision: data.revision };
            if (!await reconcile(queue)) return;
            refreshed = true;
            const stale = (error as Error)?.message === "note_changed";
            // Never replay without a fresh revision and an unchanged target.
            if ((transient || stale) && attempt === 0) continue;
            const current = queue.items.get(item)!;
            if (!canApply(queue, current)) break;
            if (transient) {
              queue.items.set(item, { ...current, phase: "retry" });
            } else {
              queue.items.delete(item);
              view?.conflict();
            }
            break;
          }
        }
        queue.jobs.shift();
        publish();
        if (queue.jobs.length || (!view && !queue.completion)) continue;
        // A successful recovery read already confirmed this revision. Do not
        // gate the undo action on a second round trip over a failing connection.
        if (!refreshed && !await reconcile(queue)) return;
        refreshed = true;
      }
      finish(queue, queue.note);
    } catch (error) {
      if (!active(queue)) return;
      if (!(error instanceof BoardReadError && error.temporary)) {
        queues.delete(id);
        view?.conflict();
        return;
      }
      // No authoritative read is possible yet. Keep every unsent intent in order.
      for (const item of queue.jobs) {
        const job = queue.items.get(item)!;
        queue.items.set(item, { ...job, phase: "retry" });
      }
    } finally {
      queue.running = false;
      for (const [item, job] of queue.items) {
        if (job.phase === "saved") queue.items.delete(item);
      }
      if (active(queue)) {
        if (!queue.items.size && !queue.completion) queues.delete(id);
        else if (queue.resume) resume(queue);
      }
      publish();
    }
  }

  function resume(queue: Queue) {
    if (queue.running) { queue.resume = true; return; }
    queue.resume = false;
    // Replacing a saved item with its undo does not move its Map key.
    // Preserve the actual order of unsent intents across a reconnect.
    queue.jobs = Array.from(new Set([...queue.jobs, ...queue.items.keys()]));
    for (const [id, job] of queue.items) queue.items.set(id, { ...job, phase: "sending" });
    void drain(queue, true);
  }

  function retry() {
    if (!valid()) return;
    for (const queue of queues.values()) {
      if (Array.from(queue.items.values()).some(job => job.phase === "retry") ||
          (!view && !queue.running && !queue.items.size && queue.completion)) resume(queue);
    }
    publish();
  }

  function tick(note: Note, row: NoteItem) {
    if (!valid() || note.archived || (row.by && row.by !== session.member_id)) return;
    let queue = queues.get(note.id);
    if (!queue) {
      const { id, day, author_id } = note;
      queue = { source: { id, day, author_id }, note, jobs: [], items: new Map(), running: false };
      queues.set(note.id, queue);
    }
    const prior = queue.items.get(row.id);
    if (prior && prior.phase !== "saved") return;
    const original = prior ? queue.note.items.find(i => i.id === row.id) : row;
    if (!original || original.text !== row.text || (original.by && original.by !== session.member_id)) return;
    const awaitingStamp = prior?.phase === "saved" && prior.checked && original.by === session.member_id && !original.at;
    queue.items.set(row.id, { original, checked: !original.by, phase: "sending", awaitingStamp });
    queue.jobs.push(row.id);
    window.addEventListener("beforeunload", guard);
    publish();
    if (!queue.running && queue.jobs.length > 1) resume(queue);
    else void drain(queue);
  }

  window.addEventListener("online", retry);
  return {
    context, valid, dispose, tick, retry, prune,
    attach(next: View) {
      view = next;
      publish();
      return () => {
        if (view !== next) return;
        view = undefined;
        if (!queues.size) dispose();
      };
    },
  };
}

export function useNoteTicks(session: LocalSession, notes: Note[], refresh: RefreshNotes,
  completed: View["completed"], conflict: View["conflict"]) {
  const [pending, setPending] = useState<Snapshot>(new Map());
  useEffect(() => {
    if (!worker?.valid() || !messageIdentityMatches(worker.context.identity, session)) {
      worker?.dispose();
      worker = createWorker(session);
    }
    return worker.attach({ refresh, completed, conflict, publish: setPending });
  }, [session, refresh, completed, conflict]);
  useEffect(() => {
    if (worker && messageIdentityMatches(worker.context.identity, session)) worker.prune(notes);
  }, [session, notes]);
  const current = () => worker && messageIdentityMatches(worker.context.identity, session) ? worker : undefined;
  function undo({ source, original }: TickCompletion["undo"]) {
    const latest = notes.find(note => note.id === source.id);
    if (!latest || !sameTickTarget(source, latest, original)) return conflict();
    current()?.tick(latest, original);
  }
  const failed = Array.from(pending.values()).reduce((count, items) =>
    count + Array.from(items.values()).filter(item => item.phase === "retry").length, 0);
  return { pending, failed, undo, retry: () => current()?.retry(), tick: (note: Note, item: NoteItem) => current()?.tick(note, item) };
}
