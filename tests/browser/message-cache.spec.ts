import ts from "typescript";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, session } from "./fixtures";
import type * as MessageCache from "@/lib/messageCache";
import type * as Lifecycle from "@/lib/messageCacheLifecycle";
import type * as MediaCache from "@/lib/mediaCacheStore";
import { makeMessage } from "@/tests/helpers/messages";

type CacheModule = typeof MessageCache & typeof Lifecycle & typeof MediaCache;
declare global { interface Window { __messageCacheTest: CacheModule;
  __mediaPending: { release: () => void; completion: Promise<void> } } }
let cacheBundle: string;

test.beforeAll(() => {
  // Test-only bundle of the shipped cache code. Native Chromium IndexedDB is not mocked.
  const files = ["messageCache", "messageCacheLifecycle", "messageList", "messageNormalization", "mediaCacheStore"];
  const modules = files.map((name) => {
    const source = readFileSync(path.resolve("lib", `${name}.ts`), "utf8");
    const code = ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
    } }).outputText;
    return `${JSON.stringify(`@/lib/${name}`)}: (exports, require) => { ${code} }`;
  }).join(",");
  cacheBundle = `(() => { const factories = { ${modules} }; const loaded = {};
    function require(id) { if (!loaded[id]) { const exports = {}; loaded[id] = exports;
      if (!factories[id]) throw Error('Unexpected test module'); factories[id](exports, require); }
      return loaded[id]; }
    window.__messageCacheTest = { ...require('@/lib/messageCache'), ...require('@/lib/messageCacheLifecycle'), ...require('@/lib/mediaCacheStore') };
  })();`;
});

test("a tab with a warm media index clears images written by another tab", async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto("/fixture-cache.html");
  await other.addScriptTag({ content: cacheBundle });
  for (const [index, tab] of [page, other].entries()) {
    await tab.evaluate(async ({ session, index }) => {
      await window.__messageCacheTest.writeCachedImageBlob(session, "photo-" + index, new Blob(["sample"]));
    }, { session, index });
  }
  const count = () => page.evaluate(async () => (await (await caches.open("family-chat-media-v3")).keys()).length);
  expect(await count()).toBe(2);
  await page.evaluate(local => window.__messageCacheTest.clearImageCacheForSession(local), session);
  expect(await count()).toBe(0);
});

test("native media cache rejects an old-tab put and delayed cleanup keeps a new login's image", async ({ page, context }) => {
  const ref = `storage://chat-images/family/${session.family_id}/fixture.png`;
  await page.evaluate(async ({ session, ref }) => {
    const store = window.__messageCacheTest;
    const put = Cache.prototype.put; let release!: () => void;
    let entered!: () => void;
    const arrived = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // Hold the actual Cache API write after the initial identity check.
    Cache.prototype.put = async function (key, response) {
      entered();
      await gate; return put.call(this, key, response);
    };
    const completion = store.writeCachedImageBlob(session, ref, new Blob(["old download"]))
      .finally(() => { Cache.prototype.put = put; });
    window.__mediaPending = { release, completion };
    await arrived;
  }, { session, ref });
  const other = await context.newPage(); await other.goto("/fixture-cache.html");
  await other.addScriptTag({ content: cacheBundle });
  await other.evaluate(async ({ session, ref }) => {
    const store = window.__messageCacheTest;
    store.invalidateMessageCacheContext(session);
    localStorage.removeItem("family-chat:session");
    localStorage.setItem("family-chat:session", JSON.stringify(session));
    await store.writeCachedImageBlob(session, ref, new Blob(["new login image"]));
  }, { session, ref });
  const result = await page.evaluate(async ({ session, ref }) => {
    const store = window.__messageCacheTest;
    window.__mediaPending.release(); await window.__mediaPending.completion;
    await store.clearImageCacheForSession(session, true);
    const image = await store.readCachedImageBlob(session, ref);
    const keys = await (await caches.open("family-chat-media-v3")).keys();
    return { text: await image?.text(), entries: keys.length, tokenInKey: keys.some((key) => key.url.includes(session.member_token)) };
  }, { session, ref });
  expect(result).toEqual({ text: "new login image", entries: 1, tokenInKey: false });
});

test.beforeEach(async ({ page }) => {
  await page.goto("/fixture-cache.html");
  await page.addScriptTag({ content: cacheBundle });
});

test("local history persists only this member's rows and retains no recalled content", async ({ page }) => {
  const current = makeMessage({ id: "mine", family_id: session.family_id, recipient_member_id: session.member_id });
  const rows = [
    current,
    makeMessage({ id: "group", family_id: session.family_id }),
    makeMessage({ id: "other-household", family_id: "other" }),
    makeMessage({ id: "not-addressed", family_id: session.family_id, recipient_member_id: "another" }),
  ];
  const result = await page.evaluate(async ({ session, rows }) => {
    const cache = window.__messageCacheTest;
    const before = await cache.upsertMessagesToCache(session, rows);
    const recalled = { ...rows[0], deleted_at: "2026-07-01T00:01:00Z", content: "synthetic text",
      image_url: "synthetic image", address: "synthetic location", effect_caption: "synthetic effect" };
    await cache.upsertMessagesToCache(session, [recalled]);
    await cache.upsertMessagesToCache(session, [rows[0]]);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("family-chat-cache");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const stored = await new Promise<typeof rows>((resolve, reject) => {
      const request = db.transaction("messages").objectStore("messages").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const removed = stored.find(row => row.id === "mine");
    return { before: before.map(row => row.id).sort(), stored: stored.map(row => row.id).sort(),
      privateMarker: removed?.recipient_member_id === session.member_id,
      recalled: !!removed?.deleted_at, redacted: !removed?.content && !removed?.image_url &&
        !removed?.effect_caption && !removed?.address };
  }, { session, rows });
  expect(result).toEqual({ before: ["group", "mine"], stored: ["group", "mine"],
    privateMarker: true, recalled: true, redacted: true });
});

test("cache keyset paging handles equal timestamps, missing anchors and newer arrivals", async ({ page }) => {
  const rows = Array.from({ length: 306 }, (_, index) => makeMessage({
    id: String(index * 2).padStart(4, "0"), family_id: session.family_id,
    created_at: "2026-10-01T09:00:00.000Z",
  }));
  const result = await page.evaluate(async ({ session, rows }) => {
    const cache = window.__messageCacheTest;
    const context = cache.captureMessageCacheContext(session);
    await cache.upsertMessagesToCache(session, rows, context);
    const latest = await cache.loadCachedMessages(session, 100, context);
    await cache.upsertMessagesToCache(session, [{ ...rows[0], id: "9000" }], context);
    const open = IDBIndex.prototype.openCursor;
    let visited = 0;
    IDBIndex.prototype.openCursor = function (...args) {
      const request = open.apply(this, args);
      request.addEventListener("success", () => { if (request.result) visited++; });
      return request;
    };
    try {
      const second = await cache.loadCachedMessages(session, 100, context, latest[0]);
      const third = await cache.loadCachedMessages(session, 100, context, {
        id: "0211", created_at: second[0].created_at,
      });
      const rest = await cache.loadCachedMessages(session, 100, context, third[0]);
      return { ids: [...rest, ...third, ...second, ...latest].map(m => m.id), visited };
    } finally {
      IDBIndex.prototype.openCursor = open;
    }
  }, { session, rows });
  expect(result.ids).toEqual(rows.map(m => m.id));
  // Up to one seek and one equal boundary per page, not a scan of all newer rows.
  expect(result.visited).toBeLessThanOrEqual(206 + 3 * 2);
});

test("native IndexedDB keeps its 1000 row bound, strips client fields, and returns the recent window", async ({ page }) => {
  const rows = Array.from({ length: 1003 }, (_, index) => makeMessage({ id: String(index).padStart(4, "0"),
    family_id: session.family_id, created_at: new Date(Date.UTC(2026, 9, 1, 0, 0, index)).toISOString(),
    local_preview_url: "blob:synthetic", upload_status: "failed", upload_progress: 0.2 }));
  const result = await page.evaluate(async ({ session, rows }) => {
    const cache = window.__messageCacheTest;
    const recent = await cache.upsertMessagesAndSyncState(session, rows, { lastSyncedSeq: 1003 });
    const all = await cache.loadCachedMessages(session, 2000);
    return { recent: recent.length, total: all.length, first: all[0].id,
      clientFields: all.some((row) => "upload_status" in row || "local_preview_url" in row),
      seq: (await cache.getSyncState(session))?.lastSyncedSeq };
  }, { session, rows });
  expect(result).toEqual({ recent: 100, total: 1000, first: "0003", clientFields: false, seq: 1003 });
});

test("steady realtime writes evict only overflow keys and return only reconciled IDs", async ({ page }) => {
  const rows = Array.from({ length: 1002 }, (_, index) => makeMessage({
    id: String(index).padStart(4, "0"), family_id: session.family_id,
    created_at: new Date(Date.UTC(2026, 9, 1, 0, 0, index)).toISOString(),
  }));
  const result = await page.evaluate(async ({ session, rows }) => {
    const cache = window.__messageCacheTest;
    const context = cache.captureMessageCacheContext(session);
    await cache.upsertMessagesAndSyncState(session, rows.slice(0, 1000), { lastSyncedSeq: 1000 }, context);
    const index = IDBIndex.prototype;
    const { getAll, openKeyCursor, openCursor } = index;
    let scans = 0, evictions = 0, windows = 0;
    index.getAll = function (...args) { scans++; return getAll.apply(this, args); };
    index.openCursor = function (...args) { windows++; return openCursor.apply(this, args); };
    index.openKeyCursor = function (...args) {
      const request = openKeyCursor.apply(this, args);
      request.addEventListener("success", () => { if (request.result) evictions++; });
      return request;
    };
    try {
      const recalled = { ...rows[999], deleted_at: rows[1001].created_at };
      const first = await cache.upsertMessagesToCache(session, [recalled, rows[999], rows[1000]], context, "written");
      const second = await cache.upsertMessagesToCache(session, [rows[999], rows[1001]], context, "written");
      const stats = { scans, evictions, windows };
      const all = await cache.loadCachedMessages(session, 2000, context);
      return { ...stats, lengths: [first.length, second.length, all.length],
        redacted: [first, second, all].every(batch => batch.find(row => row.id === "0999")?.content === null),
        first: all[0].id, last: all.at(-1)?.id, seq: (await cache.getSyncState(session, context))?.lastSyncedSeq };
    } finally {
      Object.assign(index, { getAll, openKeyCursor, openCursor });
    }
  }, { session, rows });
  expect(result).toEqual({ scans: 0, evictions: 2, windows: 0, lengths: [2, 2, 1000],
    redacted: true, first: "0002", last: "1001", seq: 1000 });
});

test("a delayed old cleanup keeps new login rows and rejects an old write context", async ({ page }) => {
  const result = await page.evaluate(async ({ session, oldRow, newRow }) => {
    const cache = window.__messageCacheTest; const old = cache.captureMessageCacheContext(session);
    await cache.upsertMessagesAndSyncState(session, [oldRow], { lastSyncedSeq: 1 }, old);
    cache.invalidateMessageCacheContext(session);
    localStorage.removeItem("family-chat:session"); localStorage.setItem("family-chat:session", JSON.stringify(session));
    const current = cache.captureMessageCacheContext(session);
    await cache.upsertMessagesAndSyncState(session, [newRow], { lastSyncedSeq: 2 }, current);
    await cache.clearMessageCacheForSession(session, true);
    let rejected = false;
    try { await cache.upsertMessagesAndSyncState(session, [oldRow], { lastSyncedSeq: 999 }, old); }
    catch { rejected = true; }
    return { rejected, ids: (await cache.loadCachedMessages(session)).map((row) => row.id),
      seq: (await cache.getSyncState(session))?.lastSyncedSeq };
  }, { session, oldRow: makeMessage({ id: "old", family_id: session.family_id }),
    newRow: makeMessage({ id: "new", family_id: session.family_id }) });
  expect(result).toEqual({ rejected: true, ids: ["new"], seq: 2 });
});

test("invalidation during a native IndexedDB write aborts both messages and checkpoint", async ({ page }) => {
  const result = await page.evaluate(async ({ session, row }) => {
    const cache = window.__messageCacheTest; const context = cache.captureMessageCacheContext(session);
    // Interrupt the actual put even on a fresh cache with no per-ID reads.
    const put = IDBObjectStore.prototype.put; let interrupted = false;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === "messages" && !interrupted) {
        interrupted = true;
        request.addEventListener("success", () => cache.invalidateMessageCacheContext(session), { once: true });
      }
      return request;
    };
    let rejected = false;
    try { await cache.upsertMessagesAndSyncState(session, [row], { lastSyncedSeq: 99 }, context); }
    catch { rejected = true; }
    finally { IDBObjectStore.prototype.put = put; }
    await cache.clearMessageCacheForSession(session, true);
    return { interrupted, rejected, rows: (await cache.loadCachedMessages(session)).length,
      state: await cache.getSyncState(session) };
  }, { session, row: makeMessage({ id: "interrupted", family_id: session.family_id }) });
  expect(result).toEqual({ interrupted: true, rejected: true, rows: 0, state: null });
});

test("native cache rejects stale recalled snapshots and keeps seq monotonic", async ({ page }) => {
  const result = await page.evaluate(async ({ session, original, recalled }) => {
    const cache = window.__messageCacheTest;
    await cache.upsertMessagesAndSyncState(session, [recalled], { lastSyncedSeq: 10 });
    await cache.upsertMessagesAndSyncState(session, [original], { lastSyncedSeq: 2 });
    return { deleted: (await cache.loadCachedMessages(session))[0].deleted_at,
      seq: (await cache.getSyncState(session))?.lastSyncedSeq };
  }, { session, original: makeMessage({ id: "recalled", family_id: session.family_id }),
    recalled: makeMessage({ id: "recalled", family_id: session.family_id, deleted_at: "2026-10-05T01:00:00Z", content: null }) });
  expect(result).toEqual({ deleted: "2026-10-05T01:00:00Z", seq: 10 });
});

test("an unavailable native cache fails safely without fabricating cached content", async ({ page }) => {
  const result = await page.evaluate(async ({ session, row }) => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    try { await window.__messageCacheTest.upsertMessagesToCache(session, [row]); return false; }
    catch (error) { return error instanceof Error && error.message === "indexeddb_unavailable"; }
  }, { session, row: makeMessage({ id: "rpc-success", family_id: session.family_id }) });
  expect(result).toBe(true);
});

test("legacy cache rows are filtered on read and cleaned on the next authorized write", async ({ page }) => {
  const result = await page.evaluate(async ({ session, row }) => {
    const cache = window.__messageCacheTest;
    await cache.registerCacheOpen(session);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("family-chat-cache"); request.onsuccess = () => resolve(request.result);
    });
    const ownerKey = `${session.family_id}:${session.member_id}`;
    const cacheVersion = cache.currentMessageCacheVersion(session);
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["messages", "sync_state"], "readwrite");
      const messages = transaction.objectStore("messages");
      messages.put({ ...row, id: "legacy", ownerKey, cacheKey: `${ownerKey}:legacy` });
      messages.put({ ...row, id: "other", ownerKey, cacheKey: `${ownerKey}:other`, cacheVersion,
        sender_member_id: "someone", recipient_member_id: "another" });
      messages.put({ ...row, id: "recalled", ownerKey, cacheKey: `${ownerKey}:recalled`, cacheVersion,
        deleted_at: "2026-07-01T00:01:00Z", content: "old body", audio_url: "old media" });
      transaction.objectStore("sync_state").put({ ownerKey, lastSyncedSeq: 999 });
      transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error);
    });
    const summary = (rows: typeof row[]) => rows.map(({ id, content, audio_url }) => ({ id, content, audio_url }));
    const before = { rows: summary(await cache.loadCachedMessages(session)), state: await cache.getSyncState(session) };
    const previews: ReturnType<typeof summary>[] = [];
    await cache.upsertMessagesAndSyncState(session, [row], { lastSyncedSeq: 1 },
      cache.captureMessageCacheContext(session), "recent", rows => previews.push(summary(rows)));
    const raw = await new Promise<typeof row[]>((resolve) => {
      const request = db.transaction("messages").objectStore("messages").getAll();
      request.onsuccess = () => resolve(request.result);
    }); db.close();
    return { before, previews, ids: (await cache.loadCachedMessages(session)).map((message) => message.id),
      stored: summary(raw), seq: (await cache.getSyncState(session))?.lastSyncedSeq };
  }, { session, row: makeMessage({ id: "authorized", family_id: session.family_id }) });
  const redacted = { id: "recalled", content: null, audio_url: null };
  expect(result).toEqual({ before: { rows: [redacted], state: null }, ids: ["authorized", "recalled"],
    previews: [[{ id: "authorized", content: "hi", audio_url: null }, redacted]],
    stored: [{ id: "authorized", content: "hi", audio_url: null }, redacted], seq: 1 });
});

test("old-version rows do not consume the current identity's recent window", async ({ page }) => {
  const ids = await page.evaluate(async ({ session, row }) => {
    const cache = window.__messageCacheTest;
    await cache.upsertMessagesToCache(session, [row]);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("family-chat-cache"); request.onsuccess = () => resolve(request.result);
    });
    const ownerKey = `${session.family_id}:${session.member_id}`;
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("messages", "readwrite");
      for (let index = 0; index < 101; index += 1) {
        const id = `legacy-${index}`;
        transaction.objectStore("messages").put({ ...row, id, ownerKey, cacheKey: `${ownerKey}:${id}`, cacheVersion: "old-version" });
      }
      transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error);
    });
    db.close();
    return (await cache.loadCachedMessages(session)).map((message) => message.id);
  }, { session, row: makeMessage({ id: "current", family_id: session.family_id }) });
  expect(ids).toEqual(["current"]);
});


for (const existingIndex of [true, false]) {
  test("upgrades v1 and stops the native cursor at the requested visible window, old index " + existingIndex, async ({ page }) => {
    const result = await page.evaluate(async ({ session, row, existingIndex }) => {
      const cache = window.__messageCacheTest;
      const ownerKey = cache.messageOwnerKey(session);
      const cacheVersion = cache.captureMessageCacheContext(session).version;
      const dbName = "family-chat-cache";
      const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          const store = db.createObjectStore("messages", { keyPath: "cacheKey" });
          store.createIndex("ownerKey", "ownerKey");
          if (existingIndex) store.createIndex("ownerCreatedAt", ["ownerKey", "created_at"]);
          db.createObjectStore("sync_state", { keyPath: "ownerKey" })
            .put({ ownerKey, cacheVersion, lastSyncedSeq: 777 });
          for (let i = 0; i < 1000; i++) {
            const id = String(1000 - i).padStart(4, "0");
            const owner = i === 999 ? session.family_id + ":someone-else" : ownerKey;
            store.put({ ...row, id, cacheKey: owner + ":" + id, ownerKey: owner,
              cacheVersion: i === 998 ? "earlier-login" : cacheVersion,
              recipient_member_id: i === 997 ? "not-this-member" : null,
              created_at: new Date(Date.UTC(2026, 9, 1, 0, 0, i)).toISOString() });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      legacy.close();

      const open = IDBIndex.prototype.openCursor;
      let visited = 0;
      let index = "";
      IDBIndex.prototype.openCursor = function (...args) {
        index = [this.objectStore.transaction.db.version, this.name, args[1]].join("/");
        const request = open.apply(this, args);
        request.addEventListener("success", () => { if (request.result) visited++; });
        return request;
      };
      try {
        const latest = await cache.loadCachedMessages(session, 3);
        const zero = await cache.loadCachedMessages(session, 0);
        const state = await cache.getSyncState(session);
        return { ids: latest.map(m => m.id), visited, index, zero, seq: state?.lastSyncedSeq };
      } finally {
        IDBIndex.prototype.openCursor = open;
      }
    }, { session, row: makeMessage({ id: "seed", family_id: session.family_id }), existingIndex });
    expect(result).toEqual({
      ids: ["0006", "0005", "0004"], visited: 5, index: "2/by_owner_created/prev", zero: [], seq: 777,
    });
  });
}

test("a stale first page in another tab cannot preview a recalled message", async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto("/fixture-cache.html");
  await other.addScriptTag({ content: cacheBundle });
  const row = makeMessage({ id: "two-tabs", family_id: session.family_id });
  await page.evaluate(async ({ session, row }) => {
    await window.__messageCacheTest.upsertMessagesAndSyncState(session,
      [{ ...row, deleted_at: row.created_at, content: null }], { lastSyncedSeq: 8 });
  }, { session, row });
  const result = await other.evaluate(async ({ session, row }) => {
    const cache = window.__messageCacheTest;
    const snapshots: boolean[] = [];
    const rows = await cache.upsertMessagesAndSyncState(session, [row], { lastSyncedSeq: 7 },
      cache.captureMessageCacheContext(session), "recent",
      first => snapshots.push(first.every(item => !!item.deleted_at && item.content === null)));
    return { snapshots, recalled: !!rows[0].deleted_at, body: rows[0].content,
      seq: (await cache.getSyncState(session))?.lastSyncedSeq };
  }, { session, row });
  expect(result).toEqual({ snapshots: [], recalled: true, body: null, seq: 8 });
  await other.close();
});
