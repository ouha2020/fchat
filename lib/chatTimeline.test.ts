import { describe, expect, it } from "vitest";
import { makeMessage } from "@/tests/helpers/messages";
import { createChatTimeline, firstExpandedRow, reuseChatRows } from "./chatTimeline";
import { mergeMessagesById } from "./messageList";

describe("incremental chat timeline", () => {
  it("bounds the dense tail without assuming wrapped text is tall", () => {
    const rows = Array.from({ length: 100 }, (_, i) => makeMessage({
      id: String(i), sender_member_id: String(i % 2), content: "家".repeat(200),
    }));
    expect(firstExpandedRow(rows, 20)).toBe(90);
    expect(firstExpandedRow(rows.map(row => ({ ...row, sender_member_id: "one" })), 20)).toBe(80);
    expect(firstExpandedRow(rows.slice(0, 28), 20)).toBe(8);
    expect(firstExpandedRow(rows.slice(0, 6), 20)).toBe(0);
  });

  it("prepends ordered pages, preserves positions and falls back for overlaps and gaps", () => {
    const timeline = createChatTimeline();
    const history = Array.from({ length: 300 }, (_, i) => makeMessage({ id: String(i).padStart(4, "0") }));
    const initial = timeline.merge(history.slice(200)).rows;
    const page = timeline.merge(history.slice(100, 200), true);
    expect(page.rows[100]).toBe(initial[0]);
    expect(timeline.unchangedPrefix(initial, page.rows)).toBe(0);
    expect(timeline.merge(history.slice(0, 110).reverse(), true).rows).toEqual(history);
    const updated = timeline.update("0217", row => ({ ...row, content: "updated" }));
    expect(updated[217].content).toBe("updated");
    expect(timeline.takeReceipts()).toHaveLength(300);
  });
  it("distinguishes a cloned assistant snapshot from a changed card on the same message", () => {
    const timeline = createChatTimeline();
    const card = makeMessage({ id: "card", message_type: "system", system_event_type: "assistant_card_created",
      system_event_payload: { actor_type: "assistant", card_id: "test", status: "pending" } });
    const original = timeline.merge([card]);
    expect(original.added).toEqual([card]);
    const replay = timeline.merge([structuredClone(card)]);
    expect(replay.rows).toBe(original.rows);
    expect(replay.added).toEqual([]);
    expect(replay.updated).toEqual([]);
    const cancelled = { ...card, system_event_payload: { ...card.system_event_payload, status: "cancelled" } };
    expect(timeline.merge([cancelled]).updated).toEqual([cancelled]);
  });

  it("queues new IDs only, retries failed receipts and drops them on retirement", () => {
    const timeline = createChatTimeline();
    const history = Array.from({ length: 1000 }, (_, i) => makeMessage({ id: String(i).padStart(4, "0") }));
    const { rows } = timeline.merge(history);
    expect(timeline.takeReceipts()).toHaveLength(1000);
    expect(timeline.merge(history.slice(-100).map(row => ({ ...row }))).rows).toBe(rows);
    const live = makeMessage({ id: "1000" });
    const next = timeline.merge([live, live]);
    expect(rows).toHaveLength(1000);
    expect(next.rows).toHaveLength(1001);
    expect(next.added).toEqual([live]);
    expect(timeline.takeReceipts()).toEqual([live]);
    expect(timeline.takeReceipts()).toEqual([]);
    timeline.retryReceipts([live.id, "missing"]);
    expect(timeline.takeReceipts()).toEqual([live]);
    timeline.retryReceipts([live.id]);
    expect(timeline.reset()).toEqual([]);
    expect(timeline.takeReceipts()).toEqual([]);
    expect(timeline.merge([live]).added).toEqual([live]);
  });

  it("retains merge precedence, recall and positions after gaps, tentative sends and removals", () => {
    const timeline = createChatTimeline();
    const first = makeMessage({ id: "first", created_at: "2026-05-01T00:00:00Z" });
    const last = makeMessage({ id: "last", created_at: "2026-08-01T00:00:00Z" });
    const middle = makeMessage({ id: "middle" });
    timeline.merge([last]);
    timeline.merge([first], true);
    const previous = timeline.merge([middle]).rows;
    expect(previous).toEqual(mergeMessagesById([last], [middle, first]));
    timeline.appendIfMissing(makeMessage({ id: "temp" }));
    timeline.remove("temp");
    timeline.update("middle", m => ({ ...m, deleted_at: last.created_at, content: null }));
    expect(timeline.merge([middle]).rows[1].content).toBeNull();
    expect(previous[1].content).toBe("hi");
    const confirmed = { ...last, family_seq: 20, created_at: "2026-02-01T12:00:00Z" };
    const moved = timeline.merge([confirmed]).rows;
    expect(moved[0]).toEqual(confirmed);
    expect(timeline.remove("first").map(m => m.id)).toEqual(["last", "middle"]);
    expect(timeline.takeReceipts().map(m => m.id)).toEqual(["last", "middle"]);
  });
});

it("reuses unchanged rows without hiding roster changes or card updates", () => {
  const empty: object[] = [];
  expect(reuseChatRows(empty, [])).toBe(empty);
  const rows = [{ id: "a", nickname: "A", avatar: null }, { id: "b", nickname: "B", avatar: null }];
  expect(reuseChatRows(rows, rows.map(row => ({ ...row })))).toBe(rows);
  const next = reuseChatRows(rows, [{ ...rows[0] }, { ...rows[1], nickname: "C" }]);
  expect(next[0]).toBe(rows[0]);
  expect(next[1].nickname).toBe("C");
  expect(reuseChatRows(rows, rows.slice().reverse())).not.toBe(rows);
  expect(reuseChatRows(rows, [])).toEqual([]);
  const cards = [{ status: { done: false } }];
  expect(reuseChatRows(cards, [{ status: { done: true } }])[0].status.done).toBe(true);
});
