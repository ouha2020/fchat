import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSyncState, loadCachedMessages, upsertMessagesAndSyncState, upsertMessagesToCache } from "@/lib/messageCache";
import { listMessages, listMessagesAfterSeq, listMessagesDelta } from "@/lib/messageService";
import { beginRedirectRead, hasCompletedTabFullSync, mergeRealtimeMessage, mergeRealtimeMessages, syncMessages } from "@/lib/messageSync";
import { makeMessage, makeSession } from "@/tests/helpers/messages";
import type { MessageSyncState } from "@/lib/messageCache";
import type { Message } from "@/types/message";
import { installLocalSession } from "@/tests/helpers/localSession";
import { invalidateMessageCacheContext, captureMessageCacheContext } from "@/lib/messageCacheLifecycle";

vi.mock("@/lib/messageCache", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/messageCache")>(),
  getSyncState: vi.fn(),
  loadCachedMessages: vi.fn(),
  upsertMessagesAndSyncState: vi.fn(),
  upsertMessagesToCache: vi.fn(),
}));
vi.mock("@/lib/messageService", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/messageService")>(),
  listMessages: vi.fn(),
  listMessagesAfterSeq: vi.fn(),
  listMessagesDelta: vi.fn(),
}));

const session = makeSession();
let state: MessageSyncState;
let cached: Map<string, Message>;
const missing = makeMessage({ id: "missing", family_seq: 2, updated_at: "2026-07-01T00:00:02.000Z" });
const notified = makeMessage({ id: "notified", family_seq: 3, updated_at: "2026-07-01T00:00:03.000Z" });

beforeEach(() => {
  vi.resetAllMocks();
  installLocalSession(session);
  state = {
    ownerKey: "f1:alice", familyId: "f1", memberId: "alice",
    cursorUpdatedAt: new Date().toISOString(), cursorId: "baseline",
    lastSyncedSeq: 1, lastFullRefreshAt: new Date().toISOString(),
    openCount: 0, isHistoryPartial: true, updatedAt: new Date().toISOString(),
  };
  cached = new Map();
  vi.mocked(getSyncState).mockImplementation(async () => ({ ...state }));
  vi.mocked(loadCachedMessages).mockImplementation(async () => [...cached.values()]);
  const saveRows = async (_session: unknown, rows: Message[]) => {
    rows.forEach((row) => cached.set(row.id, row));
    return [...cached.values()];
  };
  vi.mocked(upsertMessagesToCache).mockImplementation(saveRows);
  vi.mocked(upsertMessagesAndSyncState).mockImplementation(async (active, rows, patch) => {
    Object.assign(state, patch);
    return saveRows(active, rows);
  });
  vi.mocked(listMessagesAfterSeq).mockImplementation(async (_active, seq) =>
    [missing, notified].filter((row) => row.family_seq! > seq),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("authorized home redirect", () => {
  const key = "sync_lock:f1:alice";
  it("defers writes and uses the same lock and checkpoint as a full sync exactly once", async () => {
    const context = captureMessageCacheContext(session);
    vi.mocked(listMessages).mockResolvedValue([missing]);
    const read = beginRedirectRead(session, context)!;
    expect(listMessages).toHaveBeenCalledWith(session, 100, expect.any(AbortSignal));
    await Promise.resolve();
    expect(upsertMessagesAndSyncState).not.toHaveBeenCalled();
    expect(hasCompletedTabFullSync(session, context)).toBe(false);
    expect(beginRedirectRead(session, context)).toBeUndefined();
    const page = read.take();
    read.cancel();
    expect(window.localStorage.getItem(key)).not.toBeNull();
    expect(await page).toMatchObject({ status: "synced", messages: [missing] });
    expect(window.localStorage.getItem(key)).toBeNull();
    expect(state.lastSyncedSeq).toBe(2);
    expect(await read.take()).toBeUndefined();
    expect(hasCompletedTabFullSync(session, context)).toBe(true);
    expect(beginRedirectRead(session, context)).toBeUndefined();
    expect(listMessages).toHaveBeenCalledOnce();
    expect(upsertMessagesAndSyncState).toHaveBeenCalledOnce();
  });

  it.each(["abandoned", "new generation", "failed"])("drops an uncommitted page when %s", async reason => {
    const context = captureMessageCacheContext(session);
    let finish!: () => void;
    vi.mocked(listMessages).mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => reason === "failed" ? reject(Error("offline")) : resolve([missing]);
    }));
    const read = beginRedirectRead(session, context)!;
    if (reason === "abandoned") {
      read.cancel();
      expect(vi.mocked(listMessages).mock.calls[0][2]?.aborted).toBe(true);
    }
    const pending = read.take();
    if (reason === "new generation") invalidateMessageCacheContext(session);
    finish();
    expect(await pending).toBeUndefined();
    expect(window.localStorage.getItem(key)).toBeNull();
    expect(upsertMessagesAndSyncState).not.toHaveBeenCalled();
  });
});

describe("targeted message fetches preserve the recovery checkpoint", () => {
  it.each(["seq", "legacy"])("publishes each %s page once, including an empty delta after a cross-tab write", async mode => {
    if (mode === "legacy") {
      state.lastSyncedSeq = null;
      vi.mocked(listMessagesDelta).mockResolvedValueOnce([missing]).mockResolvedValue([]);
    } else {
      vi.mocked(listMessagesAfterSeq).mockResolvedValueOnce([missing]).mockResolvedValue([]);
    }
    const onMessages = vi.fn();
    await syncMessages(session, { onMessages });
    expect(getSyncState).toHaveBeenCalledTimes(1);
    expect(onMessages).toHaveBeenCalledTimes(1);
    expect(onMessages).toHaveBeenCalledWith([missing]);
    cached.set(notified.id, notified);
    state.cursorUpdatedAt = new Date().toISOString();
    state.lastSyncedSeq = mode === "legacy" ? null : 3;
    await syncMessages(session, { onMessages });
    expect(onMessages).toHaveBeenCalledTimes(2);
    expect(onMessages).toHaveBeenLastCalledWith([missing, notified]);
  });

  it("discards a late seq page after logout without persisting, emitting, or falling back", async () => {
    let finish!: (rows: Message[]) => void;
    const onMessages = vi.fn();
    const arrived = new Promise<void>((resolve) => vi.mocked(listMessagesAfterSeq).mockImplementation(() => {
      resolve(); return new Promise((done) => { finish = done; });
    }));
    const result = syncMessages(session, { onMessages }); await arrived;
    invalidateMessageCacheContext(session); window.localStorage.removeItem("family-chat:session");
    finish([missing]);
    await expect(result).resolves.toEqual({ status: "cancelled", messages: [] });
    expect(upsertMessagesAndSyncState).not.toHaveBeenCalled();
    expect(onMessages).not.toHaveBeenCalled(); expect(listMessagesDelta).not.toHaveBeenCalled();
  });

  it("keeps a newer owner's synchronization lock when the old request finishes", async () => {
    let finish!: (rows: Message[]) => void;
    const arrived = new Promise<void>((resolve) => vi.mocked(listMessagesAfterSeq).mockImplementation(() => {
      resolve(); return new Promise((done) => { finish = done; });
    }));
    const result = syncMessages(session); await arrived;
    const key = `sync_lock:${session.family_id}:${session.member_id}`;
    const replacement = JSON.stringify({ id: "new-operation", version: captureMessageCacheContext(session).version,
      expiresAt: Date.now() + 15000 });
    window.localStorage.setItem(key, replacement); finish([]); await result;
    expect(window.localStorage.getItem(key)).toBe(replacement);
  });

  it("does not emit if the identity expires between cache completion and the UI callback", async () => {
    vi.mocked(upsertMessagesAndSyncState).mockImplementation(async (_active, rows) => {
      queueMicrotask(() => queueMicrotask(() => invalidateMessageCacheContext(session)));
      return rows;
    });
    const onMessages = vi.fn();
    await expect(syncMessages(session, { onMessages })).resolves.toEqual({ status: "cancelled", messages: [] });
    expect(onMessages).not.toHaveBeenCalled(); expect(listMessagesDelta).not.toHaveBeenCalled();
  });

  it("keeps RPC data available when the persistent cache fails", async () => {
    vi.mocked(upsertMessagesAndSyncState).mockRejectedValue(new Error("indexeddb_unavailable"));
    const onMessages = vi.fn(); const result = await syncMessages(session, { onMessages });
    expect(result.status).toBe("synced"); expect(result.messages.map((row) => row.id)).toContain("missing");
    expect(onMessages).toHaveBeenCalled();
  });
  it.each(["single", "batch"])("recovers a gap after a %s realtime fetch arrives first", async (mode) => {
    if (mode === "single") await mergeRealtimeMessage(session, notified);
    else await mergeRealtimeMessages(session, [notified]);

    const result = await syncMessages(session);
    expect(listMessagesAfterSeq).toHaveBeenCalledWith(session, 1, 300);
    expect(result.status).toBe("synced");
    expect(result.messages.map((row) => row.id)).toContain("missing");
    expect(state.lastSyncedSeq).toBe(3);
  });

  it("preserves the timestamp checkpoint for the legacy delta fallback", async () => {
    state.lastSyncedSeq = null;
    const previousCursor = state.cursorUpdatedAt;
    vi.mocked(listMessagesDelta).mockResolvedValue([missing, notified]);
    await mergeRealtimeMessage(session, notified);
    await syncMessages(session);
    expect(listMessagesDelta).toHaveBeenCalledWith(session, previousCursor, "baseline", 300);
  });
});

describe("first synchronized window", () => {
  it("can paint a reconciled snapshot before a slow write finishes without releasing the lock", async () => {
    const snapshot = [{ ...missing, deleted_at: missing.updated_at, content: null }];
    vi.mocked(listMessages).mockResolvedValue([missing]);
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(upsertMessagesAndSyncState).mockImplementation(async (_s, _rows, _patch, _context, _mode, ready) => {
      ready?.(snapshot);
      await gate;
      throw Error("quota");
    });
    const onMessages = vi.fn();
    let ready!: (rows: Message[]) => void;
    const first = new Promise<Message[]>(resolve => { ready = resolve; });
    const task = syncMessages(session, { forceFullRefresh: true, onFirstWindow: ready, onMessages });
    expect(await first).toBe(snapshot);
    const lock = `sync_lock:${session.family_id}:${session.member_id}`;
    expect(window.localStorage.getItem(lock)).not.toBeNull();
    expect(onMessages).not.toHaveBeenCalled();
    finish();
    const result = await task;
    expect(result.messages).toBe(snapshot);
    expect(result.messages[0].content).toBeNull();
    expect(window.localStorage.getItem(lock)).toBeNull();
  });

  it("rechecks prior recalls if a write fails before the merged snapshot is available", async () => {
    cached.set(missing.id, { ...missing, deleted_at: missing.updated_at, content: null });
    vi.mocked(listMessages).mockResolvedValue([missing]);
    vi.mocked(upsertMessagesAndSyncState).mockRejectedValueOnce(Error("quota"));
    const onFirstWindow = vi.fn();
    const result = await syncMessages(session, { forceFullRefresh: true, onFirstWindow });
    expect(onFirstWindow).not.toHaveBeenCalled();
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({ id: missing.id, deleted_at: missing.updated_at, content: null });
  });

  it("discards an initial snapshot if the login expires during the write", async () => {
    vi.mocked(listMessages).mockResolvedValue([missing]);
    vi.mocked(upsertMessagesAndSyncState).mockImplementation(async (_s, rows, _patch, _context, _mode, ready) => {
      invalidateMessageCacheContext(session);
      ready?.(rows);
      return rows;
    });
    const onFirstWindow = vi.fn();
    expect(await syncMessages(session, { forceFullRefresh: true, onFirstWindow })).toEqual({
      status: "cancelled", messages: [],
    });
    expect(onFirstWindow).not.toHaveBeenCalled();
  });
});
