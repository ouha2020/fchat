import type { LocalSession } from "@/lib/authLocal";
import { captureMessageCacheContext, currentMessageCacheVersion, invalidateMessageCacheContext, isMessageContextCurrent, messageIdentityMatches,
  type MessageCacheContext } from "@/lib/messageCacheLifecycle";

type CacheOwner = Pick<LocalSession, "family_id" | "member_id" | "member_token">;
type OwnerPath = Pick<CacheOwner, "family_id" | "member_id">;
const MEDIA_CACHE_NAME = "family-chat-media-v3";
const LEGACY_MEDIA_CACHE_NAMES = ["family-chat-media-v1", "family-chat-media-v2"];
const CACHE_KEY_ORIGIN = "https://media-cache.internal/";
export const MAX_MEDIA_CACHE_ENTRIES = 128;
export const MAX_MEDIA_CACHE_BYTES = 64 * 1024 * 1024;
type MediaEntryMeta = { request: Request; size: number; storedAt: number };
const generations = new Map<string, number>();
const clearListeners = new Set<(ownerPrefix: string) => void>();
let cacheQueue: Promise<unknown> = Promise.resolve();
let cacheReady: Promise<Cache> | null = null;
const INDEX_REVISION = MEDIA_CACHE_NAME + ":revision";
type MediaIndex = { entries: Map<string, MediaEntryMeta>; bytes: number; revision: string };
let index: MediaIndex | null = null;

export function onMediaCacheOwnerCleared(listener: (ownerPrefix: string) => void): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

export function mediaCacheOwner(session: OwnerPath): string {
  return `${encodeURIComponent(session.family_id)}/${encodeURIComponent(session.member_id)}/`;
}

export function mediaCacheKey(session: OwnerPath, ref: string, version = currentMessageCacheVersion(session)): string {
  return CACHE_KEY_ORIGIN + mediaCacheOwner(session) + encodeURIComponent(version ?? "unavailable") + "/" + encodeURIComponent(ref);
}

export interface MediaCacheGeneration {
  readonly local: number;
  readonly context: MessageCacheContext;
}

export function mediaCacheGeneration(session: CacheOwner): MediaCacheGeneration {
  return { local: generations.get(mediaCacheOwner(session)) ?? 0, context: captureMessageCacheContext(session) };
}

export function mediaCacheGenerationKey(generation: MediaCacheGeneration): string {
  return `${generation.local}:${generation.context.version ?? "unavailable"}`;
}

export function isMediaCacheGenerationCurrent(session: CacheOwner, generation: MediaCacheGeneration): boolean {
  return (generations.get(mediaCacheOwner(session)) ?? 0) === generation.local &&
    messageIdentityMatches(session, generation.context.identity) && isMessageContextCurrent(generation.context);
}

function serialized<T>(operation: () => Promise<T>): Promise<T> {
  const next = cacheQueue.then(operation);
  cacheQueue = next.catch(() => undefined);
  return next;
}

async function openMediaCache(): Promise<Cache> {
  if (!cacheReady) {
    // Legacy entries have no owner boundary. Re-download through the sign API.
    cacheReady = Promise.all(LEGACY_MEDIA_CACHE_NAMES.map((name) => caches.delete(name)))
      .then(() => caches.open(MEDIA_CACHE_NAME))
      .catch((error) => {
        cacheReady = null;
        index = null;
        throw error;
      });
  }
  return cacheReady;
}

// Do not hold a tab-wide lock across downloads or puts. A suspended old
// session must not block a new login. Only reconcile metadata and evict here.
async function withIndexLock(work: () => Promise<void>): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    await navigator.locks.request(MEDIA_CACHE_NAME, work);
  } else {
    await work();
  }
}

function revision(): string | null {
  try { return window.localStorage.getItem(INDEX_REVISION); }
  catch { return null; }
}

function publishRevision(): string {
  const next = crypto.randomUUID();
  try { window.localStorage.setItem(INDEX_REVISION, next); }
  catch { /* Without shared storage the next writer rebuilds its index. */ }
  return next;
}

async function recordWrite(cache: Cache, entry: MediaEntryMeta): Promise<void> {
  const key = entry.request.url;
  const previous = index;
  const seen = revision();
  // Only a random revision is shared. Refresh membership when another tab
  // wrote, and reuse metadata for immutable refs that are still present.
  const current: MediaIndex = previous && previous.revision === seen
    ? previous : { entries: new Map(), bytes: 0, revision: "" };
  if (current !== previous) {
    const keys = await cache.keys();
    const records = await Promise.all(keys.map(async request => {
      if (request.url === key) return entry;
      const known = previous?.entries.get(request.url);
      if (known) return known;
      const response = await cache.match(request);
      if (!response) return null;
      return {
        request,
        size: Number(response.headers.get("x-media-cache-bytes") ?? 0),
        storedAt: Number(response.headers.get("x-media-cache-stored-at") ?? 0),
      };
    }));
    for (const record of records) {
      if (!record) continue;
      current.entries.set(record.request.url, record);
      current.bytes += record.size;
    }
  } else {
    current.bytes += entry.size - (current.entries.get(key)?.size ?? 0);
    current.entries.set(key, entry);
  }

  if (current.entries.size > MAX_MEDIA_CACHE_ENTRIES || current.bytes > MAX_MEDIA_CACHE_BYTES) {
    const oldest = [...current.entries.values()].sort((a, b) => a.storedAt - b.storedAt);
    for (const item of oldest) {
      if (current.entries.size <= MAX_MEDIA_CACHE_ENTRIES && current.bytes <= MAX_MEDIA_CACHE_BYTES) break;
      await cache.delete(item.request);
      current.entries.delete(item.request.url);
      current.bytes -= item.size;
    }
  }
  // Under Web Locks only the last writer holds this revision. Do not
  // generate a cross-tab storage event for every photo in the same grid.
  const raced = revision() !== seen;
  if (current !== previous || raced || typeof navigator === "undefined" || !navigator.locks) {
    current.revision = publishRevision();
  }
  index = raced ? null : current;
}

export async function readCachedImageBlob(
  session: CacheOwner,
  ref: string,
  generation = mediaCacheGeneration(session),
): Promise<Blob | null> {
  if (typeof caches === "undefined" || !generation.context.version) return null;
  try {
    if (!isMediaCacheGenerationCurrent(session, generation)) return null;
    const cache = await openMediaCache();
    if (!isMediaCacheGenerationCurrent(session, generation)) return null;
    const response = await cache.match(mediaCacheKey(session, ref, generation.context.version));
    if (!response) return null;
    const blob = await response.blob();
    return isMediaCacheGenerationCurrent(session, generation) && blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

export async function writeCachedImageBlob(
  session: CacheOwner,
  ref: string,
  blob: Blob,
  generation = mediaCacheGeneration(session),
): Promise<void> {
  if (typeof caches === "undefined" || !generation.context.version || blob.size === 0 || blob.size > MAX_MEDIA_CACHE_BYTES) return;
  try {
    await serialized(async () => {
      if (!isMediaCacheGenerationCurrent(session, generation)) return;
      const cache = await openMediaCache();
      if (!isMediaCacheGenerationCurrent(session, generation)) return;
      const key = mediaCacheKey(session, ref, generation.context.version);
      if (await cache.match(key)) return;
      if (!isMediaCacheGenerationCurrent(session, generation)) return;
      const storedAt = Date.now();
      await cache.put(key, new Response(blob, {
        headers: {
          "content-type": blob.type || "application/octet-stream",
          "x-media-cache-bytes": String(blob.size),
          "x-media-cache-stored-at": String(storedAt),
        },
      }));
      await withIndexLock(async () => {
        if (!isMediaCacheGenerationCurrent(session, generation)) {
          await cache.delete(key);
          return;
        }
        await recordWrite(cache, { request: new Request(key), size: blob.size, storedAt });
      });
    });
  } catch {
    index = null;
    // Quota/private-mode failures must not prevent showing or sending media.
  }
}

/** Invalidate synchronously so late downloads cannot refill a signed-out member's cache. */
export function clearImageCacheForSession(session: CacheOwner, alreadyInvalidated = false): Promise<void> {
  if (!alreadyInvalidated) invalidateMessageCacheContext(session);
  const owner = mediaCacheOwner(session);
  generations.set(owner, (generations.get(owner) ?? 0) + 1);
  clearListeners.forEach((listener) => listener(owner));
  if (typeof caches === "undefined") return Promise.resolve();
  return serialized(() => withIndexLock(async () => {
    const cache = await openMediaCache();
    // Logout must also cover writes from other tabs, even before a storage event.
    const keys = await cache.keys();
    const prefix = CACHE_KEY_ORIGIN + owner;
    const currentPrefix = prefix + encodeURIComponent(currentMessageCacheVersion(session) ?? "unavailable") + "/";
    const stale = keys.filter(({ url }) => url.startsWith(prefix) && !url.startsWith(currentPrefix));
    index = null;
    try {
      await Promise.all(stale.map(request => cache.delete(request)));
    } finally {
      publishRevision();
    }
  })).catch(() => undefined);
}
