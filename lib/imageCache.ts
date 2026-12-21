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
  readCachedImageBlob,
  writeCachedImageBlob,
} from "@/lib/mediaCacheStore";
import { subscribeImage } from "@/lib/imageTransfers";
export { mediaCacheKey } from "@/lib/mediaCacheStore";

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

  useEffect(() => {
    if (!enabled || !session || !ref || !isStorageBackedMediaRef(ref)) return;
    const generation = mediaCacheGeneration(session);
    const current = () => isMediaCacheGenerationCurrent(session, generation);
    if (!current()) return;
    let objectUrl: string | null = null;
    // Separate different permission contexts even for an identical storage path.
    const key = JSON.stringify([mediaCacheOwner(session), mediaCacheGenerationKey(generation),
      generation.context.generation, messageId, contextEventId, ref]);
    const release = subscribeImage(key, async (signal, progress) => {
      const cancelled = () => signal.aborted || !current();
      if (cancelled()) return null;
      const cached = await readCachedImageBlob(session, ref, generation);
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
          await writeCachedImageBlob(session, ref, blob, generation);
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
        if (source instanceof Blob) objectUrl = URL.createObjectURL(source);
        const url = typeof source === "string" ? source : objectUrl;
        setResult({ request, media: { url, status: url ? "ready" : "error", progress: null } });
      },
    });
    return () => {
      release();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [request, session, ref, messageId, contextEventId, enabled]);

  // Never give a new consumer the previous image, even for one render.
  return result?.request === request ? result.media : initialCachedMedia(ref);
}
