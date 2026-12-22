import { describe, expect, it } from "vitest";
import { makeMessage } from "@/tests/helpers/messages";
import { createChatTimeline } from "./chatTimeline";
import { mergeMessagesById } from "./messageList";

describe("incremental chat timeline", () => {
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
