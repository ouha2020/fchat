import type { Message } from "@/types/message";
import { compareMessageTime, mergeMessageRevision } from "./messageList";

function sameRow(a: Message, b: Message) {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof Message)[];
  return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]));
}

// One per mounted thread. Only event handlers and async completions write to
// the index. React gets immutable snapshots and never runs side effects in
// an updater. Cold history inserts may reorder rows, live appends do not.
export function createChatTimeline() {
  let rows: Message[] = [];
  const positions = new Map<string, number>();
  const receiptCandidates = new Set<string>();

  function reindex(start: number) {
    for (let i = start; i < rows.length; i++) positions.set(rows[i].id, i);
  }

  function merge(batch: Message[], preferCurrent = false) {
    let next = rows;
    let reorder = false;
    const added: Message[] = [];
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
      if (next === rows) next = rows.slice();
      if (current.created_at !== merged.created_at) reorder = true;
      next[index] = merged;
    }
    rows = next;
    if (reorder) {
      rows.sort(compareMessageTime);
      reindex(0);
    }
    return { rows, added };
  }

  return {
    merge,
    appendIfMissing(row: Message) {
      if (positions.has(row.id)) return rows;
      positions.set(row.id, rows.length);
      receiptCandidates.add(row.id);
      rows = [...rows, row];
      return rows;
    },
    update(id: string, change: (row: Message) => Message) {
      const index = positions.get(id);
      if (index !== undefined) {
        rows = rows.slice();
        rows[index] = change(rows[index]);
      }
      return rows;
    },
    remove(id: string) {
      const index = positions.get(id);
      if (index !== undefined) {
        rows = rows.slice();
        rows.splice(index, 1);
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
      rows = [];
      return rows;
    },
  };
}
