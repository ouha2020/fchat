"use client";

import { useEffect, useMemo, useState } from "react";

import type { LocalSession } from "@/lib/authLocal";
import { resolveMediaUrl, type ResolvedMedia } from "@/lib/mediaClient";
import { isStorageBackedMediaRef } from "@/lib/mediaRefs";
import { safeHttpUrl } from "@/lib/security";
import {
  isMediaCacheGenerationCurrent,
  mediaCacheGeneration,
  mediaCacheGenerationKey,
  mediaCacheOwner,
  onMediaCacheOwnerCleared,
  readCachedImageBlob,
  writeCachedImageBlob,
  type MediaCacheGeneration,
} from "@/lib/mediaCacheStore";
import { subscribeImage } from "@/lib/imageTransfers";
export { mediaCacheKey } from "@/lib/mediaCacheStore";

const MAX_READY_OBJECT_URLS = 32;

interface ReadyObjectUrlEntry {
  owner: string;
  generation: MediaCacheGeneration;
  session: LocalSession;
  url: string;
  activeRefs: number;
}

const readyObjectUrls = new Map<string, ReadyObjectUrlEntry>();
let ownerClearUnsubscribed = true;

function ensureOwnerClearListener(): void {
  if (!ownerClearUnsubscribed) return;
  ownerClearUnsubscribed = false;
  onMediaCacheOwnerCleared((owner) => {
    for (const [key, entry] of readyObjectUrls) {
      if (entry.owner === owner && !isMediaCacheGenerationCurrent(entry.session, entry.generation)) {
        URL.revokeObjectURL(entry.url);
        readyObjectUrls.delete(key);
      }
    }
  });
}

function evictOverflowObjectUrls(): void {
  if (readyObjectUrls.size <= MAX_READY_OBJECT_URLS) return;
  for (const [key, entry] of readyObjectUrls) {
    if (readyObjectUrls.size <= MAX_READY_OBJECT_URLS) break;
    if (entry.activeRefs <= 0) {
      URL.revokeObjectURL(entry.url);
      readyObjectUrls.delete(key);
    }
  }
}

function getReadyObjectUrl(
  key: string,
  session: LocalSession,
  generation: MediaCacheGeneration,
): ReadyObjectUrlEntry | null {
  ensureOwnerClearListener();
  const entry = readyObjectUrls.get(key);
  if (!entry) return null;
  if (!isMediaCacheGenerationCurrent(session, generation) || !isMediaCacheGenerationCurrent(entry.session, entry.generation)) {
    URL.revokeObjectURL(entry.url);
    readyObjectUrls.delete(key);
    return null;
  }
  // Refresh LRU order.
  readyObjectUrls.delete(key);
  readyObjectUrls.set(key, entry);
  return entry;
}

// Chat images live in Supabase Storage and are fetched through short-lived
// signed URLs that rotate every few minutes. Without a persistent copy the
// browser re-downloads the full image on every rotation, every navigation,
// and every app restart — wasteful, and a broken image whenever the network
// blips. We keep the decoded bytes in the Cache API keyed by the *stable*
// storage ref (not the rotating signed URL), so a downloaded image is served
// locally until it is evicted or the member signs out.

function cacheApiAvailable(): boolean {
  return typeof caches !== "undefined";
}

/**
 * Seed the local cache with bytes we already hold (e.g. an image the user just
 * uploaded), keyed by its storage ref, so the normal display path serves it
 * instantly with no re-download.
 */
export async function cacheImageBlob(
  session: LocalSession,
  ref: string,
  blob: Blob,
): Promise<void> {
  if (!isStorageBackedMediaRef(ref)) return;
  await writeCachedImageBlob(session, ref, blob);
}

function directMediaUrl(ref: string | null | undefined): string | null {
  if (isStorageBackedMediaRef(ref ?? null)) return null;
  return safeHttpUrl(ref ?? null);
}

interface CachedImageOptions {
  messageId?: string | null;
  contextEventId?: string | null;
  enabled?: boolean;
}

export interface CachedImage extends ResolvedMedia {
  /** Download progress 0..1 while fetching from network; null when unknown. */
  progress: number | null;
}

function initialCachedMedia(ref: string | null | undefined): CachedImage {
  if (!ref?.trim()) return { url: null, status: "error", progress: null };
  const direct = directMediaUrl(ref);
  if (direct) return { url: direct, status: "ready", progress: null };
  return { url: null, status: "loading", progress: null };
}

// Stream the response so we can report real download progress (matching the
// upload-side progress ring). Falls back to a plain blob read when the length
// is unknown or streaming is unsupported.
async function downloadBlobWithProgress(
  response: Response,
  onProgress: (fraction: number) => void,
  isCancelled: () => boolean,
): Promise<Blob> {
  const total = Number(response.headers.get("content-length") ?? "");
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.body || !Number.isFinite(total) || total <= 0) {
    return response.blob();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (isCancelled()) {
      await reader.cancel().catch(() => undefined);
      throw new DOMException("cancelled", "AbortError");
    }
    if (value) {
      chunks.push(value);
      received += value.length;
      onProgress(Math.min(1, received / total));
    }
  }
  return new Blob(chunks as BlobPart[], contentType ? { type: contentType } : undefined);
}

/**
 * Resolve a chat image ref to a displayable URL, preferring a locally cached
 * copy. Storage-backed refs are downloaded once and served from the Cache API
 * thereafter; plain http(s) refs are returned as-is (the browser HTTP cache
 * already handles those). Falls back to the rotating signed URL if the Cache
 * API is unavailable or a download fails. Mirrors the `{ url, status }` shape
 * of `useResolvedMedia` so callers get the same loading/error affordances.
 */
export function useCachedImage(
  session: LocalSession | null,
  ref: string | null | undefined,
  options: CachedImageOptions = {},
): CachedImage {
  const messageId = options.messageId ?? null;
  const contextEventId = options.contextEventId ?? null;
  const enabled = options.enabled ?? true;
  const request = useMemo(() => ({ session, ref, messageId, contextEventId, enabled }),
    [session, ref, messageId, contextEventId, enabled]);
  const [result, setResult] = useState<{ request: typeof request; media: CachedImage } | null>(null);

  const isStorageRef = Boolean(session && ref && isStorageBackedMediaRef(ref));
  const generation = enabled && isStorageRef && session ? mediaCacheGeneration(session) : null;
  const cacheKey = enabled && isStorageRef && session && ref && generation
    ? JSON.stringify([mediaCacheOwner(session), mediaCacheGenerationKey(generation),
        generation.context.generation, messageId, contextEventId, ref])
    : null;
  const readyEntry = cacheKey && session && generation
    ? getReadyObjectUrl(cacheKey, session, generation)
    : null;
  const readyUrl = readyEntry?.url ?? null;

  useEffect(() => {
    if (!enabled || !session || !ref || !isStorageBackedMediaRef(ref) || !cacheKey) return;
    ensureOwnerClearListener();
    const activeGeneration = mediaCacheGeneration(session);
    const current = () => isMediaCacheGenerationCurrent(session, activeGeneration);
    if (!current()) return;

    let retainedEntry: ReadyObjectUrlEntry | null = null;
    let entryReleased = false;
    const retain = (entry: ReadyObjectUrlEntry) => {
      if (retainedEntry === entry) return;
      entry.activeRefs += 1;
      retainedEntry = entry;
      entryReleased = false;
    };
    const releaseRetained = () => {
      if (!retainedEntry || entryReleased) return;
      entryReleased = true;
      retainedEntry.activeRefs = Math.max(0, retainedEntry.activeRefs - 1);
      if (!isMediaCacheGenerationCurrent(retainedEntry.session, retainedEntry.generation)) {
        if (readyObjectUrls.get(cacheKey) === retainedEntry) {
          URL.revokeObjectURL(retainedEntry.url);
          readyObjectUrls.delete(cacheKey);
        }
      } else {
        evictOverflowObjectUrls();
      }
    };

    const hit = getReadyObjectUrl(cacheKey, session, activeGeneration);
    if (hit) {
      retain(hit);
      return releaseRetained;
    }

    const owner = mediaCacheOwner(session);
    const release = subscribeImage(cacheKey, async (signal, progress) => {
      const cancelled = () => signal.aborted || !current();
      if (cancelled()) return null;
      const cached = await readCachedImageBlob(session, ref, activeGeneration);
      if (cancelled()) return null;
      if (cached) return cached;

      let signed: string | null = null;
      for (const forceRefresh of [false, true]) {
        signed = await resolveMediaUrl(session, ref, { messageId, contextEventId, forceRefresh });
        if (!signed || cancelled()) return null;
        if (!cacheApiAvailable()) return signed;
        try {
          const response = await fetch(signed, { signal });
          if (cancelled()) return null;
          // Expired storage URL. Re-authorize once through /api/media/sign.
          // A rejected signing request never reaches the download path.
          if ([400, 401, 403, 410].includes(response.status)) {
            if (forceRefresh) return null;
            continue;
          }
          if (!response.ok) return response.status >= 500 ? signed : null;
          const blob = await downloadBlobWithProgress(response, progress, cancelled);
          if (cancelled()) return null;
          await writeCachedImageBlob(session, ref, blob, activeGeneration);
          return cancelled() ? null : blob;
        } catch {
          // Some browsers can display signed images but disallow reading their bytes.
          return cancelled() ? null : signed;
        }
      }
      return null;
    }, {
      progress: progress => {
        if (current()) setResult({ request, media: { url: null, status: "loading", progress } });
      },
      complete: source => {
        if (!current()) return;
        let url: string | null = null;
        if (source instanceof Blob) {
          const existing = getReadyObjectUrl(cacheKey, session, activeGeneration);
          if (existing) {
            retain(existing);
            url = existing.url;
          } else {
            const created = URL.createObjectURL(source);
            const entry: ReadyObjectUrlEntry = {
              owner,
              generation: activeGeneration,
              session,
              url: created,
              activeRefs: 0,
            };
            readyObjectUrls.set(cacheKey, entry);
            retain(entry);
            evictOverflowObjectUrls();
            url = created;
          }
        } else if (typeof source === "string") {
          url = source;
        }
        setResult({ request, media: { url, status: url ? "ready" : "error", progress: null } });
      },
    });
    return () => {
      release();
      releaseRetained();
    };
  }, [request, session, ref, messageId, contextEventId, enabled, cacheKey]);

  // Offscreen storage tiles must keep url null so the browser drops <img> bitmaps.
  if (!enabled && isStorageRef) {
    return { url: null, status: "loading", progress: null };
  }
  if (readyUrl) {
    return { url: readyUrl, status: "ready", progress: null };
  }
  // Never give a new consumer the previous image, even for one render.
  return result?.request === request ? result.media : initialCachedMedia(ref);
}
