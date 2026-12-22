"use client";

import { useEffect, useMemo, useState } from "react";

import type { LocalSession } from "@/lib/authLocal";
import {
  isStorageBackedMediaRef,
  resolveStorageMediaRef,
} from "@/lib/mediaRefs";
import { safeHttpUrl } from "@/lib/security";
import {
  isMediaCacheGenerationCurrent,
  mediaCacheGeneration,
  mediaCacheGenerationKey,
  mediaCacheOwner,
} from "@/lib/mediaCacheStore";

interface ResolveMediaOptions {
  messageId?: string | null;
  contextEventId?: string | null;
  refreshKey?: number;
  forceRefresh?: boolean;
  enabled?: boolean;
}

interface SignResponse {
  url?: string;
  results?: Array<{ url?: string | null }>;
  error?: string;
}

interface PendingSignItem {
  cacheKey: string;
  session: LocalSession;
  generation: ReturnType<typeof mediaCacheGeneration>;
  ref: string;
  messageId: string | null;
  contextEventId: string | null;
  controller: AbortController;
  promise: Promise<string | null>;
  resolve: (url: string | null) => void;
  reject: (err: unknown) => void;
}

interface QueuedBatch {
  session: LocalSession;
  generation: ReturnType<typeof mediaCacheGeneration>;
  items: PendingSignItem[];
}

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const pendingSignedUrls = new Map<string, { promise: Promise<string | null>; controller: AbortController }>();
const microtaskBatches = new Map<string, QueuedBatch>();
let batchFlushScheduled = false;
let batchSignSupported = true;
const MAX_SIGNED_URL_CACHE_ENTRIES = 256;
const MAX_SIGN_BATCH_SIZE = 20;
const SIGNED_URL_TTL_MS = 4 * 60 * 1000;
const SIGNED_URL_RETRY_MS = 15 * 1000;
const SIGNED_URL_MAX_RETRIES = 3;

export function clearSignedMediaCacheForSession(session: LocalSession): void {
  const prefix = `${mediaCacheOwner(session)}|`;
  const generation = mediaCacheGeneration(session);
  const currentPrefix = `${prefix}${mediaCacheGenerationKey(generation)}|${generation.context.generation}|`;
  for (const key of signedUrlCache.keys()) {
    if (key.startsWith(prefix) && !key.startsWith(currentPrefix)) signedUrlCache.delete(key);
  }
  for (const [key, request] of pendingSignedUrls) {
    if (key.startsWith(prefix) && !key.startsWith(currentPrefix)) {
      request.controller.abort();
      pendingSignedUrls.delete(key);
    }
  }
  for (const [batchKey, batch] of microtaskBatches) {
    if (batchKey.startsWith(prefix) && !batchKey.startsWith(currentPrefix)) {
      for (const item of batch.items) {
        item.controller.abort();
        item.resolve(null);
      }
      microtaskBatches.delete(batchKey);
    }
  }
}

function storeSignedUrl(cacheKey: string, url: string): string | null {
  const signedUrl = safeHttpUrl(url);
  if (!signedUrl) return null;
  signedUrlCache.delete(cacheKey);
  signedUrlCache.set(cacheKey, {
    url: signedUrl,
    expiresAt: Date.now() + SIGNED_URL_TTL_MS,
  });
  while (signedUrlCache.size > MAX_SIGNED_URL_CACHE_ENTRIES) {
    const oldestKey = signedUrlCache.keys().next().value as string;
    signedUrlCache.delete(oldestKey);
  }
  return signedUrl;
}

function finishPendingEntry(item: PendingSignItem): void {
  if (pendingSignedUrls.get(item.cacheKey)?.controller === item.controller) {
    pendingSignedUrls.delete(item.cacheKey);
  }
}

async function dispatchSingleSign(item: PendingSignItem): Promise<void> {
  if (item.controller.signal.aborted || !isMediaCacheGenerationCurrent(item.session, item.generation)) {
    finishPendingEntry(item);
    item.resolve(null);
    return;
  }
  const timeout = setTimeout(() => item.controller.abort(), 30_000);
  try {
    const res = await fetch("/api/media/sign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        memberId: item.session.member_id,
        memberToken: item.session.member_token,
        ref: item.ref,
        messageId: item.messageId,
        contextEventId: item.contextEventId,
      }),
      signal: item.controller.signal,
    });
    const payload = (await res.json().catch(() => null)) as SignResponse | null;
    if (!isMediaCacheGenerationCurrent(item.session, item.generation)) {
      item.resolve(null);
      return;
    }
    // Access failures are permanent. Only network/server failures should retry.
    if (res.status >= 500) {
      item.reject(new Error(`media sign failed: ${res.status}`));
      return;
    }
    if (!res.ok || !payload?.url) {
      item.resolve(null);
      return;
    }
    item.resolve(storeSignedUrl(item.cacheKey, payload.url));
  } catch (err) {
    if (!isMediaCacheGenerationCurrent(item.session, item.generation)) {
      item.resolve(null);
    } else {
      item.reject(err);
    }
  } finally {
    clearTimeout(timeout);
    finishPendingEntry(item);
  }
}

async function dispatchBatchSign(
  session: LocalSession,
  generation: ReturnType<typeof mediaCacheGeneration>,
  rawItems: PendingSignItem[],
): Promise<void> {
  const active: PendingSignItem[] = [];
  for (const item of rawItems) {
    if (item.controller.signal.aborted || !isMediaCacheGenerationCurrent(session, generation)) {
      finishPendingEntry(item);
      item.resolve(null);
    } else {
      active.push(item);
    }
  }
  if (active.length === 0) return;
  if (active.length === 1 || !batchSignSupported) {
    await Promise.all(active.map((item) => dispatchSingleSign(item)));
    return;
  }

  const batchController = new AbortController();
  const onItemAbort = () => {
    if (active.every((item) => item.controller.signal.aborted)) {
      batchController.abort();
    }
  };
  for (const item of active) {
    item.controller.signal.addEventListener("abort", onItemAbort, { once: true });
  }
  const timeout = setTimeout(() => {
    for (const item of active) item.controller.abort();
    batchController.abort();
  }, 30_000);

  let fallbackItems: PendingSignItem[] | null = null;
  try {
    const first = active[0];
    const res = await fetch("/api/media/sign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        memberId: session.member_id,
        memberToken: session.member_token,
        ref: first.ref,
        messageId: first.messageId,
        contextEventId: first.contextEventId,
        items: active.map((item) => ({
          ref: item.ref,
          messageId: item.messageId,
          contextEventId: item.contextEventId,
        })),
      }),
      signal: batchController.signal,
    });
    const payload = (await res.json().catch(() => null)) as SignResponse | null;
    if (!isMediaCacheGenerationCurrent(session, generation)) {
      for (const item of active) item.resolve(null);
      return;
    }
    if (res.status >= 500) {
      const error = new Error(`media sign failed: ${res.status}`);
      for (const item of active) item.reject(error);
      return;
    }
    if (!res.ok) {
      for (const item of active) item.resolve(null);
      return;
    }
    if (Array.isArray(payload?.results)) {
      active.forEach((item, index) => {
        const url = payload.results?.[index]?.url;
        item.resolve(typeof url === "string" ? storeSignedUrl(item.cacheKey, url) : null);
      });
    } else if (payload?.url) {
      // Compatibility fallback for single-ref stubs returning legacy { url }.
      batchSignSupported = false;
      first.resolve(storeSignedUrl(first.cacheKey, payload.url));
      finishPendingEntry(first);
      fallbackItems = active.slice(1);
    } else {
      for (const item of active) item.resolve(null);
    }
  } catch (err) {
    if (!isMediaCacheGenerationCurrent(session, generation)) {
      for (const item of active) item.resolve(null);
    } else {
      for (const item of active) item.reject(err);
    }
  } finally {
    clearTimeout(timeout);
    for (const item of active) {
      item.controller.signal.removeEventListener("abort", onItemAbort);
      if (!fallbackItems?.includes(item)) finishPendingEntry(item);
    }
  }

  if (fallbackItems && fallbackItems.length > 0) {
    await Promise.all(fallbackItems.map((item) => dispatchSingleSign(item)));
  }
}

function scheduleBatchFlush(): void {
  if (batchFlushScheduled) return;
  batchFlushScheduled = true;
  queueMicrotask(() => {
    batchFlushScheduled = false;
    const batches = [...microtaskBatches.values()];
    microtaskBatches.clear();
    for (const batch of batches) {
      for (let i = 0; i < batch.items.length; i += MAX_SIGN_BATCH_SIZE) {
        void dispatchBatchSign(
          batch.session,
          batch.generation,
          batch.items.slice(i, i + MAX_SIGN_BATCH_SIZE),
        );
      }
    }
  });
}

export async function resolveMediaUrl(
  session: LocalSession | null,
  ref: string | null | undefined,
  options: ResolveMediaOptions = {},
): Promise<string | null> {
  const trimmed = ref?.trim();
  if (!trimmed) return null;

  const media = resolveStorageMediaRef(trimmed);
  const legacyUrl = safeHttpUrl(trimmed);
  if (legacyUrl && !media) return legacyUrl;
  if (!media || !session) return null;

  const generation = mediaCacheGeneration(session);
  if (!isMediaCacheGenerationCurrent(session, generation)) return null;
  const ownerPrefix = `${mediaCacheOwner(session)}|${mediaCacheGenerationKey(generation)}|${generation.context.generation}`;
  const cacheKey = [
    ownerPrefix,
    options.messageId ?? "",
    options.contextEventId ?? "",
    trimmed,
  ].join("|");
  // The LRU already caps unused entries. Expire only the requested key here.
  const cached = signedUrlCache.get(cacheKey);
  if (!options.forceRefresh && cached && cached.expiresAt > Date.now()) {
    signedUrlCache.delete(cacheKey);
    signedUrlCache.set(cacheKey, cached);
    return cached.url;
  }
  if (cached) signedUrlCache.delete(cacheKey);
  const pending = pendingSignedUrls.get(cacheKey);
  if (pending) return pending.promise;

  const controller = new AbortController();
  let resolve!: (url: string | null) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<string | null>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const item: PendingSignItem = {
    cacheKey,
    session,
    generation,
    ref: trimmed,
    messageId: options.messageId ?? null,
    contextEventId: options.contextEventId ?? null,
    controller,
    promise,
    resolve,
    reject,
  };
  pendingSignedUrls.set(cacheKey, { promise, controller });

  let queued = microtaskBatches.get(ownerPrefix);
  if (!queued) {
    queued = { session, generation, items: [] };
    microtaskBatches.set(ownerPrefix, queued);
  }
  queued.items.push(item);
  scheduleBatchFlush();
  return promise;
}

export type MediaResolveStatus = "loading" | "ready" | "error";

export interface ResolvedMedia {
  url: string | null;
  status: MediaResolveStatus;
}

export function useResolvedMedia(
  session: LocalSession | null,
  ref: string | null | undefined,
  options: ResolveMediaOptions = {},
): ResolvedMedia {
  const stableOptions = useMemo(
    () => ({
      messageId: options.messageId ?? null,
      contextEventId: options.contextEventId ?? null,
      refreshKey: options.refreshKey ?? 0,
      forceRefresh: Boolean(options.forceRefresh),
      enabled: options.enabled ?? true,
    }),
    [
      options.messageId,
      options.contextEventId,
      options.refreshKey,
      options.forceRefresh,
      options.enabled,
    ],
  );
  // Leaving and re-entering the viewport should not reset a playing audio element.
  const { messageId, contextEventId, refreshKey, forceRefresh } = stableOptions;
  const source = useMemo(() => ({ session, ref, messageId, contextEventId, refreshKey, forceRefresh }),
    [session, ref, messageId, contextEventId, refreshKey, forceRefresh]);
  const [result, setResult] = useState<{ source: typeof source; media: ResolvedMedia } | null>(null);

  useEffect(() => {
    if (!stableOptions.enabled) return;
    let cancelled = false;
    let resolving = false;
    let denied = false;
    let refreshTimer: number | null = null;
    let retriesLeft = SIGNED_URL_MAX_RETRIES;
    const isStorageRef = isStorageBackedMediaRef(ref ?? null) && Boolean(session);
    const publish = (media: ResolvedMedia) => {
      setResult((prior) => prior?.source === source && prior.media.status === media.status &&
        prior.media.url === media.url ? prior : { source, media });
    };

    const clearRefreshTimer = () => {
      if (refreshTimer) {
        window.clearTimeout(refreshTimer);
        refreshTimer = null;
      }
    };

    const resolve = () => {
      clearRefreshTimer();
      if (cancelled || denied || resolving || document.visibilityState !== "visible" ||
          (isStorageRef && navigator.onLine === false)) return;
      resolving = true;
      resolveMediaUrl(session, ref, stableOptions)
        .then((resolved) => {
          if (cancelled) return;
          // null here is a permanent failure (ref deleted / access revoked);
          // retrying would just poll the sign endpoint forever.
          denied = !resolved;
          publish({ url: resolved, status: resolved ? "ready" : "error" });
          if (isStorageRef && resolved) {
            retriesLeft = SIGNED_URL_MAX_RETRIES;
            refreshTimer = window.setTimeout(resolve, SIGNED_URL_TTL_MS);
          }
        })
        .catch(() => {
          if (cancelled) return;
          if (isStorageRef && retriesLeft > 0) {
            retriesLeft -= 1;
            publish({ url: null, status: "loading" });
            refreshTimer = window.setTimeout(resolve, SIGNED_URL_RETRY_MS);
          } else {
            publish({ url: null, status: "error" });
          }
        }).finally(() => { resolving = false; });
    };

    const handleVisibility = () => {
      clearRefreshTimer();
      if (document.visibilityState === "visible") resolve();
    };
    if (isStorageRef) window.addEventListener("online", resolve);
    document.addEventListener("visibilitychange", handleVisibility);
    resolve();
    return () => {
      cancelled = true;
      clearRefreshTimer();
      window.removeEventListener("online", resolve);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [session, ref, source, stableOptions]);

  return result?.source === source ? result.media : initialMedia(ref);
}

function initialMedia(ref: string | null | undefined): ResolvedMedia {
  if (!ref?.trim()) return { url: null, status: "error" };
  const direct = safeDirectMediaUrl(ref);
  if (direct) return { url: direct, status: "ready" };
  return { url: null, status: "loading" };
}

function safeDirectMediaUrl(ref: string | null | undefined): string | null {
  if (isStorageBackedMediaRef(ref ?? null)) return null;
  return safeHttpUrl(ref ?? null);
}
