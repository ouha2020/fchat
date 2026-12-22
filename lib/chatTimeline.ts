import type { Message } from "@/types/message";
import { compareMessageTime, mergeMessageRevision } from "./messageList";

// Keep a screenful of full bubbles on first paint, even on a tall phone.
// Use only minimum heights, never estimate a row's actual scroll position.
// A change of sender guarantees a separate 44px byline above ordinary text.
export function firstExpandedRow(rows: readonly Message[], maxRows: number): number {
  const earliest = Math.max(0, rows.length - maxRows);
  // In a short conversation keep the original full tail available for
  // scrolling and keyboard traversal before the first observer callback.
  if (rows.length <= 2 * maxRows) return earliest;
  let index = rows.length;
  let covered = 0;
  while (index > earliest && covered < 960) {
    const row = rows[--index];
    const ordinary = row.message_type === "text" && row.content && !row.deleted_at && !row.upload_status;
    if (ordinary) {
      covered += row.sender_member_id !== rows[index - 1]?.sender_member_id ? 96 : 48;
    }
  }
  return index;
}

// IndexedDB and RPCs return fresh objects for unchanged system payloads.
// Compare their scalar fields without serializing a message on every poll.
function samePayload(a: Message["system_event_payload"], b: Message["system_event_payload"]) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]));
}

function sameRow(a: Message, b: Message) {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof Message)[];
  return keys.length === Object.keys(b).length && keys.every(key => key === "system_event_payload"
    ? samePayload(a[key], b[key]) : Object.is(a[key], b[key]));
}

// One per mounted thread. Only event handlers and async completions write to
// the index. React gets immutable snapshots and never runs side effects in
// an updater. Cold history inserts may reorder rows, live appends do not.
export function createChatTimeline() {
  let rows: Message[] = [];
  const positions = new Map<string, number>();
  const receiptCandidates = new Set<string>();
  // Snapshot hints contain no messages, credentials or links to older arrays.
  // A React transition can skip snapshots, so only trust adjacent revisions.
  const revisions = new WeakMap<Message[], { revision: number; changedFrom: number }>();
  let revision = 0;

  function publish(next: Message[], changedFrom: number) {
    if (next !== rows) revisions.set(next, { revision: ++revision, changedFrom });
    rows = next;
    return rows;
  }

  function reindex(start: number) {
    for (let i = start; i < rows.length; i++) positions.set(rows[i].id, i);
  }

  function merge(batch: Message[], preferCurrent = false) {
    // Keyset pages are usually a strictly older, ordered prefix. Skip
    // sorting the whole thread, but leave overlaps to revision merging.
    if (preferCurrent && rows.length && batch.length && compareMessageTime(batch[batch.length - 1], rows[0]) < 0) {
      const ids = new Set<string>();
      const prefix = batch.every((row, i) => {
        if (positions.has(row.id) || ids.has(row.id) || (i > 0 && compareMessageTime(batch[i - 1], row) > 0)) return false;
        ids.add(row.id);
        return true;
      });
      if (prefix) {
        publish(batch.concat(rows), 0);
        reindex(0);
        for (const id of ids) receiptCandidates.add(id);
        return { rows, added: batch, updated: [] as Message[] };
      }
    }
    let next = rows;
    let changedFrom = rows.length;
    let reorder = false;
    const added: Message[] = [];
    const updated: Message[] = [];
    for (const row of batch) {
      const index = positions.get(row.id);
      if (index === undefined) {
        if (next === rows) next = rows.slice();
        const tail = next.at(-1);
        if (tail && compareMessageTime(tail, row) > 0) reorder = true;
        positions.set(row.id, next.length);
        receiptCandidates.add(row.id);
        next.push(row);
        added.push(row);
        continue;
      }
      const current = next[index];
      const merged = preferCurrent ? mergeMessageRevision(row, current) : mergeMessageRevision(current, row);
      if (sameRow(current, merged)) continue;
      changedFrom = Math.min(changedFrom, index);
      if (next === rows) next = rows.slice();
      if (current.created_at !== merged.created_at) reorder = true;
      next[index] = merged;
      updated.push(merged);
    }
    if (reorder) next.sort(compareMessageTime);
    publish(next, reorder ? 0 : changedFrom);
    if (reorder) reindex(0);
    return { rows, added, updated };
  }

  return {
    merge,
    unchangedPrefix(before: Message[], after: Message[]) {
      const a = revisions.get(before);
      const b = revisions.get(after);
      return a && b && a.revision + 1 === b.revision ? b.changedFrom : 0;
    },
    appendIfMissing(row: Message) {
      if (positions.has(row.id)) return rows;
      positions.set(row.id, rows.length);
      receiptCandidates.add(row.id);
      return publish([...rows, row], rows.length);
    },
    update(id: string, change: (row: Message) => Message) {
      const index = positions.get(id);
      if (index !== undefined) {
        const next = rows.slice();
        next[index] = change(rows[index]);
        publish(next, index);
      }
      return rows;
    },
    remove(id: string) {
      const index = positions.get(id);
      if (index !== undefined) {
        const next = rows.slice();
        next.splice(index, 1);
        publish(next, index);
        positions.delete(id);
        receiptCandidates.delete(id);
        reindex(index);
      }
      return rows;
    },
    takeReceipts() {
      const candidates: Message[] = [];
      for (const id of receiptCandidates) {
        const index = positions.get(id);
        if (index !== undefined) candidates.push(rows[index]);
      }
      receiptCandidates.clear();
      return candidates;
    },
    retryReceipts(ids: string[]) {
      for (const id of ids) if (positions.has(id)) receiptCandidates.add(id);
    },
    reset() {
      positions.clear();
      receiptCandidates.clear();
      return publish([], 0);
    },
  };
}

// Passive roster, card and notice reads often return the same rows. Preserve
// object identity at unchanged positions, including across partial updates.
// Changed nested values are intentionally treated as new data.
export function reuseChatRows<T extends object>(current: T[], incoming: T[]): T[] {
  if (!incoming.length) return current.length ? incoming : current;
  let changed = current.length !== incoming.length;
  const next = incoming.map((row, index) => {
    const prior = current[index];
    if (prior === row) return prior;
    if (prior) {
      const keys = Object.keys(row) as (keyof T)[];
      if (keys.length === Object.keys(prior).length &&
          keys.every(key => Object.hasOwn(prior, key) && Object.is(prior[key], row[key]))) return prior;
    }
    changed = true;
    return row;
  });
  return changed ? next : current;
}
