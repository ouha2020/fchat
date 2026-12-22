"use client";

import type { LocalSession } from "@/lib/authLocal";
import {
  pageCheckpoint,
  getSyncState,
  loadCachedMessages,
  registerCacheOpen,
  type MessageSyncState,
  type SyncCursor,
  upsertMessagesAndSyncState,
  upsertMessagesToCache,
} from "@/lib/messageCache";
import {
  listMessages,
  listMessagesAfterSeq,
  listMessagesDelta,
} from "@/lib/messageService";
import type { Message } from "@/types/message";
import { filterVisibleMessages, mergeMessagesById } from "@/lib/messageList";
import { assertMessageContext, captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches, type MessageCacheContext } from "@/lib/messageCacheLifecycle";

const FULL_REFRESH_LIMIT = 100;
const DELTA_LIMIT = 300;
const MAX_DELTA_PAGES = 5;
const LOCK_TTL_MS = 15_000;
const LOCK_RETRY_DELAYS_MS = [140, 360, 720] as const;
const FULL_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STALE_CURSOR_MS = 7 * 24 * 60 * 60 * 1000;
const FULL_REFRESH_OPEN_COUNT = 10;
const MAX_TAB_FULL_SYNC_KEYS = 16;
const completedTabFullSyncs = new Set<string>();

function tabFullSyncKey(session: LocalSession, context: MessageCacheContext): string {
  return `${session.family_id}:${session.member_id}:${context.version ?? ""}:${context.generation}`;
}

export function hasCompletedTabFullSync(
  session: LocalSession,
  context = captureMessageCacheContext(session),
): boolean {
  if (!isMessageContextCurrent(context)) return false;
  return completedTabFullSyncs.has(tabFullSyncKey(session, context));
}

interface SyncOptions {
  forceFullRefresh?: boolean;
  onFirstWindow?: (messages: Message[]) => void;
  onMessages?: (messages: Message[]) => void;
}

export interface MessageSyncResult {
  status: "synced" | "locked" | "failed" | "cancelled";
  messages: Message[];
  isHistoryPartial?: boolean;
  redirectCursor?: SyncCursor;
  fullCursor?: SyncCursor;
}

export async function loadCachedMessagesForSession(
  session: LocalSession,
  limit = FULL_REFRESH_LIMIT,
  context = captureMessageCacheContext(session),
  before?: Pick<Message, "created_at" | "id">,
): Promise<Message[]> {
  return loadCachedMessages(session, limit, context, before);
}

export async function syncMessages(
  session: LocalSession,
  options: SyncOptions = {},
): Promise<MessageSyncResult> {
  const context = captureMessageCacheContext(session);
  if (!isMessageContextCurrent(context)) return { status: "cancelled", messages: [] };
  // A successful sync already returns its merged page. Only read the separate
  // fallback snapshot if we actually need it, with the original identity.
  const fallback = async (status: "failed" | "locked"): Promise<MessageSyncResult> => {
    if (!isMessageContextCurrent(context)) return { status: "cancelled", messages: [] };
    const messages = await loadCachedMessagesForSession(session, FULL_REFRESH_LIMIT, context).catch(() => []);
    return isMessageContextCurrent(context) ? { status, messages } : { status: "cancelled", messages: [] };
  };
  let lock = acquireSyncLock(session, context);
  for (const delayMs of LOCK_RETRY_DELAYS_MS) {
    if (lock) break;
    await sleep(delayMs);
    if (!isMessageContextCurrent(context)) return { status: "cancelled", messages: [] };
    lock = acquireSyncLock(session, context);
  }
  if (!lock) {
    return fallback("locked");
  }

  try {
    if (options.forceFullRefresh) {
      return await runFullRefresh(session, true, context, options.onMessages, options.onFirstWindow);
    }
    const state = await getSyncState(session, context).catch(() => null);
    assertMessageContext(context);
    const shouldFullRefresh =
      !state?.cursorUpdatedAt ||
      !state.cursorId ||
      !state.lastFullRefreshAt ||
      state.openCount >= FULL_REFRESH_OPEN_COUNT ||
      Date.now() - new Date(state.lastFullRefreshAt).getTime() >
        FULL_REFRESH_INTERVAL_MS ||
      Date.now() - new Date(state.cursorUpdatedAt).getTime() > STALE_CURSOR_MS;

    const result = shouldFullRefresh
      ? await runFullRefresh(session, true, context, options.onMessages)
      : await runDeltaSync(session, state, context, options.onMessages);
    return result;
  } catch {
    if (!isMessageContextCurrent(context)) return { status: "cancelled", messages: [] };
    return fallback("failed");
  } finally {
    releaseSyncLock(session, lock);
  }
}

export async function noteMessageCacheOpen(session: LocalSession): Promise<void> {
  await registerCacheOpen(session);
}

export async function forceRefreshMessages(
  session: LocalSession,
  onMessages?: (messages: Message[]) => void,
): Promise<MessageSyncResult> {
  return syncMessages(session, { forceFullRefresh: true, onMessages });
}

export async function mergeRealtimeMessage(
  session: LocalSession,
  message: Message,
  context = captureMessageCacheContext(session),
): Promise<Message[]> {
  // A targeted fetch can arrive ahead of missing rows. Only an ordered sync
  // page may advance the checkpoint used to recover those rows.
  return mergeRealtimeMessages(session, [message], context);
}

export async function mergeRealtimeMessages(
  session: LocalSession,
  incoming: Message[],
  context = captureMessageCacheContext(session),
): Promise<Message[]> {
  assertMessageContext(context, session);
  if (incoming.length === 0) {
    return loadCachedMessagesForSession(session, FULL_REFRESH_LIMIT, context);
  }
  // The mounted timeline already has the recent window. Only reconcile
  // these IDs, including any newer revisions or tombstones already on disk.
  const messages = await upsertMessagesToCache(session, incoming, context, "written").catch(() => {
    assertMessageContext(context, session);
    return [];
  });
  assertMessageContext(context, session);
  return messages.length ? messages : filterVisibleMessages(incoming, session);
}

async function runDeltaSync(
  session: LocalSession,
  state: MessageSyncState,
  context: MessageCacheContext,
  onMessages?: (messages: Message[]) => void,
): Promise<MessageSyncResult> {
  if (typeof state.lastSyncedSeq === "number") {
    try {
      return await runSeqSync(session, state.lastSyncedSeq, context, onMessages);
    } catch {
      assertMessageContext(context);
      // Keep the pre-seq cursor path as a deploy-drift fallback.
    }
  }

  let pages = 0;
  let didHitPageLimit = false;
  let latestMessages = await loadCachedMessagesForSession(session, FULL_REFRESH_LIMIT, context).catch(() => []);

  try {
    while (pages < MAX_DELTA_PAGES) {
      assertMessageContext(context);
      const rows = await listMessagesDelta(
        session,
        state.cursorUpdatedAt,
        state.cursorId,
        DELTA_LIMIT,
      );
      assertMessageContext(context);
      if (rows.length === 0) break;

      const { cursor, lastSyncedSeq } = pageCheckpoint(rows);
      latestMessages = await persistSyncPage(session, rows, {
        ...cursor,
        lastSyncedSeq,
      }, context, latestMessages);
      assertMessageContext(context);
      onMessages?.(latestMessages);

      state = {
        ...state,
        cursorUpdatedAt: cursor.cursorUpdatedAt,
        cursorId: cursor.cursorId,
        lastSyncedSeq: lastSyncedSeq ?? state.lastSyncedSeq,
      };
      pages += 1;
      if (rows.length < DELTA_LIMIT) break;
      if (pages >= MAX_DELTA_PAGES) didHitPageLimit = true;
    }
  } catch {
    assertMessageContext(context);
    // Delta RPC can be temporarily unavailable during deploy/migration drift.
    // Fall back to the existing recent-window refresh so users still see chat.
    return runFullRefresh(session, true, context, onMessages);
  }

  if (didHitPageLimit) {
    return runFullRefresh(session, true, context, onMessages);
  }

  assertMessageContext(context);
  // An empty delta can still have a newer cached window from another tab.
  // Nonempty pages have already been delivered inside the loop.
  if (pages === 0 && latestMessages.length > 0) onMessages?.(latestMessages);
  return { status: "synced", messages: latestMessages };
}

async function runSeqSync(
  session: LocalSession,
  afterSeq: number,
  context: MessageCacheContext,
  onMessages?: (messages: Message[]) => void,
): Promise<MessageSyncResult> {
  let currentSeq = afterSeq;
  let pages = 0;
  let didHitPageLimit = false;
  let latestMessages = await loadCachedMessagesForSession(session, FULL_REFRESH_LIMIT, context).catch(() => []);

  while (pages < MAX_DELTA_PAGES) {
    assertMessageContext(context);
    const rows = await listMessagesAfterSeq(session, currentSeq, DELTA_LIMIT);
    assertMessageContext(context);
    if (rows.length === 0) break;

    const { cursor, lastSyncedSeq: latestSeq } = pageCheckpoint(rows);
    latestMessages = await persistSyncPage(session, rows, {
      ...cursor,
      lastSyncedSeq: latestSeq,
    }, context, latestMessages);
    assertMessageContext(context);
    onMessages?.(latestMessages);

    if (typeof latestSeq === "number") currentSeq = Math.max(currentSeq, latestSeq);
    pages += 1;
    if (rows.length < DELTA_LIMIT) break;
    if (pages >= MAX_DELTA_PAGES) didHitPageLimit = true;
  }

  if (didHitPageLimit) {
    return runFullRefresh(session, true, context, onMessages);
  }

  assertMessageContext(context);
  if (pages === 0 && latestMessages.length > 0) onMessages?.(latestMessages);
  return { status: "synced", messages: latestMessages };
}

// A validated home redirect can overlap the network read with loading the
// chat route. The same lock spans the read and commit. No rows, checkpoints
// or "full sync completed" flags are written until chat takes the handoff.
export function beginRedirectRead(session: LocalSession, context: MessageCacheContext) {
  if (!context.version || !messageIdentityMatches(context.identity, session) ||
      !isMessageContextCurrent(context) || hasCompletedTabFullSync(session, context)) return;
  const lock = acquireSyncLock(session, context);
  if (!lock) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOCK_TTL_MS - 1_000);
  const page = listMessages(session, FULL_REFRESH_LIMIT, controller.signal)
    .catch(() => null).finally(() => clearTimeout(timer));
  let taken = false;
  return {
    cancel() {
      if (taken) return;
      taken = true;
      clearTimeout(timer);
      controller.abort();
      releaseSyncLock(session, lock);
    },
    async take() {
      if (taken) return;
      taken = true;
      try {
        const rows = await page;
        if (!rows || controller.signal.aborted || !isMessageContextCurrent(context)) return;
        const checkpoint = pageCheckpoint(rows);
        const result = await commitFullRefresh(session, rows, true, context, checkpoint);
        return { ...result, redirectCursor: checkpoint.cursor };
      } finally {
        releaseSyncLock(session, lock);
      }
    },
  };
}

async function runFullRefresh(
  session: LocalSession,
  isHistoryPartial: boolean,
  context: MessageCacheContext,
  onMessages?: (messages: Message[]) => void,
  onFirstWindow?: SyncOptions["onFirstWindow"],
): Promise<MessageSyncResult> {
  assertMessageContext(context);
  const rows = await listMessages(session, FULL_REFRESH_LIMIT);
  return commitFullRefresh(session, rows, isHistoryPartial, context, pageCheckpoint(rows), onMessages, onFirstWindow);
}

async function commitFullRefresh(
  session: LocalSession, rows: Message[], isHistoryPartial: boolean, context: MessageCacheContext,
  checkpoint: ReturnType<typeof pageCheckpoint>,
  onMessages?: (messages: Message[]) => void,
  onFirstWindow?: SyncOptions["onFirstWindow"],
): Promise<MessageSyncResult> {
  assertMessageContext(context);
  const messages = await persistSyncPage(session, rows, {
    ...checkpoint.cursor,
    lastSyncedSeq: checkpoint.lastSyncedSeq,
    lastFullRefreshAt: new Date().toISOString(),
    openCount: 0,
    isHistoryPartial,
  }, context, [], onFirstWindow);
  assertMessageContext(context);
  const key = tabFullSyncKey(session, context);
  completedTabFullSyncs.delete(key);
  completedTabFullSyncs.add(key);
  while (completedTabFullSyncs.size > MAX_TAB_FULL_SYNC_KEYS) {
    const oldest = completedTabFullSyncs.values().next().value;
    if (oldest === undefined) break;
    completedTabFullSyncs.delete(oldest);
  }
  // mergeMessagesById in persistSyncPage already orders by created_at and ID.
  onMessages?.(messages);
  return { status: "synced", messages, isHistoryPartial, fullCursor: checkpoint.cursor };
}

function syncLockKey(session: LocalSession): string {
  return `sync_lock:${session.family_id}:${session.member_id}`;
}

function acquireSyncLock(session: LocalSession, context: MessageCacheContext): string | null {
  if (!isMessageContextCurrent(context)) return null;
  const id = crypto.randomUUID();
  const key = syncLockKey(session);
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as { expiresAt?: number; version?: string };
      if (parsed.expiresAt && parsed.expiresAt > now && parsed.version === context.version) return null;
    }
    window.localStorage.setItem(
      key,
      JSON.stringify({
        id,
        version: context.version,
        expiresAt: now + LOCK_TTL_MS,
      }),
    );
    return id;
  } catch {
    return id;
  }
}

function releaseSyncLock(session: LocalSession, id: string): void {
  if (typeof window === "undefined") return;
  try {
    const key = syncLockKey(session);
    const raw = window.localStorage.getItem(key);
    if (raw && JSON.parse(raw).id === id) window.localStorage.removeItem(key);
  } catch {
    // Best effort only.
  }
}

async function persistSyncPage(
  session: LocalSession, rows: Message[], patch: Parameters<typeof upsertMessagesAndSyncState>[2],
  context: MessageCacheContext, previous: Message[],
  onFirstWindow?: SyncOptions["onFirstWindow"],
): Promise<Message[]> {
  let complete: Message[] | undefined;
  const cached = await upsertMessagesAndSyncState(session, rows, patch, context, "recent", snapshot => {
    if (!isMessageContextCurrent(context)) return;
    complete = snapshot;
    onFirstWindow?.(snapshot);
  }).catch(async () => {
    // A failed put does not imply that reads are unavailable. Another tab may
    // already have persisted a recall newer than this response.
    if (complete || !isMessageContextCurrent(context)) return [];
    const latest = await loadCachedMessagesForSession(session, FULL_REFRESH_LIMIT, context).catch(() => []);
    return previous.length ? mergeMessagesById(previous, latest) : latest;
  });
  assertMessageContext(context);
  // The first window already includes all normalized, visible incoming rows
  // merged with any newer local recalls. Never undo that merge on write failure.
  return complete ?? mergeMessagesById(cached.length ? cached : previous, rows);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
