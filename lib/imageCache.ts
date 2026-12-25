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
import { readThumbnail, subscribeImage } from "@/lib/imageTransfers";
import { MESSAGE_SESSION_KEY, MESSAGE_VERSION_PREFIX } from "@/lib/messageCacheLifecycle";
export { mediaCacheKey } from "@/lib/mediaCacheStore";

const MAX_READY_OBJECT_URLS = 32;
// Bound retained, encoded blobs. In-use images stay pinned until released.
const MAX_READY_BYTES = 16 * 1024 * 1024;
// A highly compressed photo can decode to tens of MiB. Use the intrinsic
// pixels of already loaded images as a second LRU weight. Never force decode.
const MAX_READY_PIXEL_BYTES = 32 * 1024 * 1024;

// Slow disks should delay further downloads before they can accumulate an
// unbounded queue. A stalled Cache API may outlive even an aborted transfer.
const BACKGROUND_WRITES = 4;
export function imageWriteMode(count: number, totalBytes: number) {
  if (count > BACKGROUND_WRITES * 2 || totalBytes > MAX_READY_BYTES * 2) return "skip";
  if (count > BACKGROUND_WRITES || totalBytes > MAX_READY_BYTES) return "wait";
  return "background";
}

let writing = 0;
let writingBytes = 0;
function persistDownload(session: LocalSession, ref: string, blob: Blob, generation: MediaCacheGeneration) {
  const mode = imageWriteMode(writing + 1, writingBytes + blob.size);
  if (mode === "skip") return;
  writing++;
  writingBytes += blob.size;
  const write = writeCachedImageBlob(session, ref, blob, generation).catch(() => undefined).finally(() => {
    writing--;
    writingBytes -= blob.size;
  });
  return mode === "wait" ? write : undefined;
}

interface ReadyObjectUrlEntry {
  owner: string;
  generation: MediaCacheGeneration;
  session: LocalSession;
  url: string;
  bytes: number;
  pixelBytes: number;
  activeRefs: number;
}

const readyObjectUrls = new Map<string, ReadyObjectUrlEntry>();
let listening = false;

function dropReadyImage(key: string, entry: ReadyObjectUrlEntry) {
  if (readyObjectUrls.get(key) !== entry) return;
  readyObjectUrls.delete(key);
  URL.revokeObjectURL(entry.url);
}

function ensureOwnerClearListener(): void {
  if (listening) return;
  listening = true;
  const purge = (owner?: string) => {
    for (const [key, entry] of readyObjectUrls) {
      if ((!owner || entry.owner === owner) && !isMediaCacheGenerationCurrent(entry.session, entry.generation)) {
        dropReadyImage(key, entry);
      }
    }
  };
  onMediaCacheOwnerCleared(purge);
  window.addEventListener("storage", ({ key }) => {
    if (!key || key === MESSAGE_SESSION_KEY || key.startsWith(MESSAGE_VERSION_PREFIX)) purge();
  });
}

function evictOverflowObjectUrls(): void {
  // Derive both weights from the small LRU itself. No accounting to undo
  // on logout, late image events or a revoked object URL.
  let encoded = 0;
  let decoded = 0;
  for (const entry of readyObjectUrls.values()) {
    encoded += entry.bytes;
    decoded += entry.pixelBytes;
  }
  for (const [key, entry] of readyObjectUrls) {
    if (readyObjectUrls.size <= MAX_READY_OBJECT_URLS && encoded <= MAX_READY_BYTES && decoded <= MAX_READY_PIXEL_BYTES) break;
    if (entry.activeRefs) continue;
    encoded -= entry.bytes;
    decoded -= entry.pixelBytes;
    dropReadyImage(key, entry);
  }
}

// Only account for object URLs owned by this cache. A late image event
// from a retired login cannot match an object URL created for a new one.
export function trackLoadedImage({ currentTarget: image }: { currentTarget: HTMLImageElement }) {
  const url = image.currentSrc || image.src;
  if (!url.startsWith("blob:")) return;
  for (const entry of readyObjectUrls.values()) {
    if (entry.url !== url) continue;
    const bytes = image.naturalWidth * image.naturalHeight * 4;
    if (bytes <= entry.pixelBytes) return;
    entry.pixelBytes = bytes;
    evictOverflowObjectUrls();
    return;
  }
}

// Render can be interrupted. Only committed consumers may change recency
// or revoke a URL. The key includes the owner, generation and media context.
function peekReadyImage(key: string) {
  const entry = readyObjectUrls.get(key);
  return entry && isMediaCacheGenerationCurrent(entry.session, entry.generation) ? entry : null;
}

// Chat images live in Supabase Storage and are fetched through short-lived
// signed URLs that rotate every few minutes. Without a persistent copy the
// browser re-downloads the full image on every rotation, every navigation,
// and every app restart — wasteful, and a broken image whenever the network
// blips. We keep the encoded bytes in the Cache API keyed by the *stable*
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
  thumbnail?: boolean;
  preview?: boolean;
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
  const thumbnail = options.thumbnail ?? false;
  const preview = options.preview ?? false;
  const isStorageRef = Boolean(session && ref && isStorageBackedMediaRef(ref));
  const generation = enabled && isStorageRef && session ? mediaCacheGeneration(session) : null;
  const cacheKey = enabled && isStorageRef && session && ref && generation
    ? JSON.stringify([mediaCacheOwner(session), mediaCacheGenerationKey(generation),
        generation.context.generation, messageId, contextEventId, ref])
    : null;
  const request = useMemo(() => ({ session, ref, messageId, contextEventId, enabled, cacheKey }),
    [session, ref, messageId, contextEventId, enabled, cacheKey]);
  const [result, setResult] = useState<{ request: typeof request; media: CachedImage } | null>(null);
  const readyUrl = cacheKey && session && generation && isMediaCacheGenerationCurrent(session, generation)
    ? peekReadyImage(cacheKey)?.url : null;

  useEffect(() => {
    if (!enabled || !session || !ref || !isStorageBackedMediaRef(ref) || !cacheKey) return;
    ensureOwnerClearListener();
    const activeGeneration = mediaCacheGeneration(session);
    const current = () => isMediaCacheGenerationCurrent(session, activeGeneration);
    if (!current()) return;

    let retained: ReadyObjectUrlEntry | null = null;
    const retain = (entry: ReadyObjectUrlEntry) => {
      retained = entry;
      entry.activeRefs++;
      readyObjectUrls.delete(cacheKey);
      readyObjectUrls.set(cacheKey, entry);
      evictOverflowObjectUrls();
      return entry.url;
    };
    const releaseRetained = () => {
      if (!retained) return;
      const entry = retained;
      retained = null;
      entry.activeRefs--;
      if (!isMediaCacheGenerationCurrent(entry.session, entry.generation)) dropReadyImage(cacheKey, entry);
      else evictOverflowObjectUrls();
    };

    const hit = peekReadyImage(cacheKey);
    if (hit) {
      retain(hit);
      return releaseRetained;
    }

    let progressFrame = 0;
    let fraction = 0;
    const stopProgress = () => {
      if (progressFrame) cancelAnimationFrame(progressFrame);
      progressFrame = 0;
    };
    const release = subscribeImage(cacheKey, async (signal, progress) => {
      const cancelled = () => signal.aborted || !current();
      if (cancelled()) return null;
      const read = () => readCachedImageBlob(session, ref, activeGeneration);
      const cached = await (thumbnail ? readThumbnail(read) : read());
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
          // Grid tiles have no progress ring. Keep their body in the browser
          // instead of collecting every chunk and updating React per packet.
          const blob = await (thumbnail || preview ? response.blob() : downloadBlobWithProgress(response, progress, cancelled));
          if (cancelled()) return null;
          const backpressure = persistDownload(session, ref, blob, activeGeneration);
          if (backpressure) await backpressure;
          return cancelled() ? null : blob;
        } catch {
          // Some browsers can display signed images but disallow reading their bytes.
          return cancelled() ? null : signed;
        }
      }
      return null;
    }, {
      progress: progress => {
        if (thumbnail || preview) return;
        fraction = progress;
        if (progressFrame) return;
        progressFrame = requestAnimationFrame(() => {
          progressFrame = 0;
          if (current()) setResult({ request, media: { url: null, status: "loading", progress: fraction } });
        });
      },
      complete: source => {
        stopProgress();
        if (!current()) return;
        let url: string | null = null;
        if (source instanceof Blob) {
          url = retain(peekReadyImage(cacheKey) ?? {
            owner: mediaCacheOwner(session), generation: activeGeneration, session,
            url: URL.createObjectURL(source), bytes: source.size, pixelBytes: 0, activeRefs: 0,
          });
        } else if (typeof source === "string") {
          url = source;
        }
        setResult({ request, media: { url, status: url ? "ready" : "error", progress: null } });
      },
    }, preview);
    return () => {
      stopProgress();
      release();
      releaseRetained();
    };
  }, [request, session, ref, messageId, contextEventId, enabled, cacheKey, thumbnail, preview]);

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
