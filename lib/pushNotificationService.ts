"use client";

import { registerAppWorker } from "@/lib/serviceWorkerRegistration";
import type { LocalSession } from "@/lib/authLocal";
import type { TranslationKey } from "@/lib/i18n";
import { assertMessageContext, captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";

export type PushPlatform = "ios" | "android" | "desktop" | "unknown";

export interface PushPreferences {
  messagesEnabled: boolean;
  locationEnabled: boolean;
  importantEnabled: boolean;
}

export interface PushSupportState {
  supported: boolean;
  reason?: "missing_vapid_key" | "unsupported" | "ios_not_standalone";
  platform: PushPlatform;
  isIos: boolean;
  isStandalone: boolean;
  permission: NotificationPermission | "unsupported";
}

const PREF_PREFIX = "family-chat:push-preferences:";
export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  messagesEnabled: true,
  locationEnabled: true,
  importantEnabled: false,
};

function storedPushPreferences(session: LocalSession): PushPreferences | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(prefKey(session));
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<PushPreferences>;
    if (typeof stored?.messagesEnabled !== "boolean") return null;
    return { ...DEFAULT_PUSH_PREFERENCES, ...stored };
  } catch {
    return null;
  }
}

export function getPushPreferences(session: LocalSession): PushPreferences {
  return storedPushPreferences(session) ?? DEFAULT_PUSH_PREFERENCES;
}

export function savePushPreferences(
  session: LocalSession,
  preferences: PushPreferences,
): void {
  if (typeof window === "undefined") return;
  const key = prefKey(session);
  try {
    window.localStorage.setItem(key, JSON.stringify(preferences));
  } catch {
    // A failed write must not leave an old opt-in behind or interrupt unsubscribe.
    // Missing preferences never authorize automatic registration.
    try { window.localStorage.removeItem(key); } catch { /* Storage is unavailable. */ }
  }
}

export function getPushSupportState(): PushSupportState {
  const platform = detectPlatform();
  const isIos = platform === "ios";
  const isStandalone = isStandalonePwa();
  const permission =
    typeof Notification === "undefined" ? "unsupported" : Notification.permission;
  const hasVapidKey = Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY);
  const supported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined" &&
    hasVapidKey &&
    (!isIos || isStandalone);

  return {
    supported,
    reason: !hasVapidKey
      ? "missing_vapid_key"
      : typeof window === "undefined" ||
          !("serviceWorker" in navigator) ||
          !("PushManager" in window) ||
          typeof Notification === "undefined"
        ? "unsupported"
        : isIos && !isStandalone
          ? "ios_not_standalone"
          : undefined,
    platform,
    isIos,
    isStandalone,
    permission,
  };
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function subscribeToPush(
  session: LocalSession,
  preferences: PushPreferences,
): Promise<void> {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const support = getPushSupportState();
  if (!support.supported) {
    throw new Error(support.reason ?? "unsupported");
  }

  const permission = await Notification.requestPermission();
  assertMessageContext(context);
  if (permission !== "granted") {
    throw new Error(permission === "denied" ? "permission_denied" : "permission_default");
  }

  const registration = await ensureServiceWorker();
  assertMessageContext(context);
  const existing = await registration.pushManager.getSubscription();
  assertMessageContext(context);
  let subscription = existing;
  if (existing) {
    const replace = isPushSubscriptionExpired(existing.expirationTime) ||
      (await lookupServerSubscription(session, existing.endpoint))?.disabled_reason === "gone";
    assertMessageContext(context);
    if (replace) {
      // A provider 404/410 is permanent. Re-saving the same URL cannot repair it.
      await existing.unsubscribe();
      assertMessageContext(context);
      subscription = null;
    }
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToArrayBuffer(
        process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
      ),
    });
    assertMessageContext(context);
    if (subscription.endpoint === existing?.endpoint || isPushSubscriptionExpired(subscription.expirationTime)) {
      throw new Error("push_subscribe_failed");
    }
  }

  const nextPreferences = toNewMessagePushPreferences(preferences);
  await savePushSubscription(session, subscription, nextPreferences);
  assertMessageContext(context);
  savePushPreferences(session, nextPreferences);
}

export async function savePushSubscription(
  session: LocalSession,
  subscription: PushSubscription,
  preferences: PushPreferences,
): Promise<void> {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const response = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      memberId: session.member_id,
      memberToken: session.member_token,
      familyId: session.family_id,
      subscription: subscription.toJSON(),
      platform: detectPlatform(),
      preferences,
    }),
  });
  assertMessageContext(context);
  if (!response.ok) throw new Error("push_subscribe_failed");
}

export async function unsubscribePush(session: LocalSession): Promise<void> {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const subscription = await getCurrentPushSubscription();
  assertMessageContext(context);
  // An omitted endpoint would opt out every device belonging to this member.
  if (!subscription?.endpoint) {
    savePushPreferences(session, { ...getPushPreferences(session), messagesEnabled: false });
    return;
  }
  const response = await fetch("/api/push/unsubscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      memberId: session.member_id,
      memberToken: session.member_token,
      endpoint: subscription.endpoint,
    }),
  });
  assertMessageContext(context);
  if (!response.ok) throw new Error("push_unsubscribe_failed");
  savePushPreferences(session, { ...getPushPreferences(session), messagesEnabled: false });
  await subscription.unsubscribe().catch(() => undefined);
}

export function updatePushPresence(
  session: LocalSession,
  isActive: boolean,
  keepalive = false,
  currentPage = "app",
): void {
  fetch("/api/push/presence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      memberId: session.member_id,
      memberToken: session.member_token,
      currentPage,
      isActive,
    }),
    keepalive,
  }).catch(() => undefined);
}

export function requestMessagePush(
  session: LocalSession,
  messageId: string,
): void {
  const context = captureMessageCacheContext(session);
  const request = () => fetch("/api/push/send-message-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      memberId: session.member_id,
      memberToken: session.member_token,
      messageId,
    }),
    keepalive: true,
  });

  // The server claims each message once. A lost HTTP request can be retried
  // safely, but individual provider failures belong to the server's queue.
  const dispatch = async () => {
    if (!isMessageContextCurrent(context)) return;
    try {
      const response = await request();
      if (response.ok && (await response.json()).ok === true) return;
      if (!response.ok && response.status < 500) return;
    } catch {
      // A network change may interrupt the POST before it reaches the server.
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (isMessageContextCurrent(context)) await request();
  };
  void dispatch().catch(() => undefined);
}

export interface PushDiagnostics {
  permission: NotificationPermission | "unsupported";
  swRegistered: boolean;
  subscriptionExists: boolean;
  subscriptionEndpointHost: string | null;
  subscriptionEndpointFingerprint: string | null;
  subscriptionExpiration: number | null;
  platform: PushPlatform;
  isStandalone: boolean;
  serverSubscriptions: ServerSubscriptionInfo[];
  presence: { current_page: string | null; is_active: boolean; last_seen_at: string | null } | null;
}

export interface ServerSubscriptionInfo {
  id: string;
  endpointHost: string;
  endpointFingerprint: string;
  platform: string;
  enabled: boolean;
  messages_enabled: boolean;
  location_enabled: boolean;
  important_enabled: boolean;
  last_notified_at: string | null;
  disabled_at: string | null;
  disabled_reason: string | null;
  created_at: string;
  updated_at: string;
}

export function isPushSubscriptionExpired(expiration: number | null): boolean {
  return expiration != null && expiration <= Date.now();
}

function subscriptionForFingerprint(
  subscriptions: ServerSubscriptionInfo[],
  fingerprint: string | null,
) {
  if (!fingerprint) return undefined;
  return subscriptions.find((entry) => entry.endpointFingerprint === fingerprint);
}

export function currentPushEndpoint(diagnostics: PushDiagnostics | null) {
  if (!diagnostics) return undefined;
  return subscriptionForFingerprint(
    diagnostics.serverSubscriptions, diagnostics.subscriptionEndpointFingerprint,
  );
}

function messagesEnabled(entry: ServerSubscriptionInfo): boolean {
  return entry.enabled && entry.messages_enabled && !entry.disabled_at && !entry.disabled_reason;
}

export function isPushReady(diagnostics: PushDiagnostics | null): boolean {
  const entry = currentPushEndpoint(diagnostics);
  return Boolean(diagnostics?.permission === "granted" && diagnostics.swRegistered &&
    diagnostics.subscriptionExists && !isPushSubscriptionExpired(diagnostics.subscriptionExpiration) &&
    entry && messagesEnabled(entry));
}

async function fetchServerPushState(
  session: LocalSession,
): Promise<Pick<PushDiagnostics, "serverSubscriptions" | "presence">> {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  const resp = await fetch("/api/push/diagnostics", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ memberId: session.member_id, memberToken: session.member_token }),
  });
  if (!resp.ok) throw new Error("push_diagnostics_failed");
  const data = await resp.json();
  assertMessageContext(context);
  if (data?.ok !== true || !Array.isArray(data.subscriptions)) {
    throw new Error("push_diagnostics_failed");
  }
  return { serverSubscriptions: data.subscriptions, presence: data.presence ?? null };
}

async function lookupServerSubscription(session: LocalSession, endpoint: string) {
  const context = captureMessageCacheContext(session);
  const fingerprint = await endpointFingerprint(endpoint);
  assertMessageContext(context);
  if (!fingerprint) throw new Error("push_diagnostics_failed");
  const { serverSubscriptions } = await fetchServerPushState(session);
  return subscriptionForFingerprint(serverSubscriptions, fingerprint);
}

export async function fetchPushDiagnostics(
  session: LocalSession,
): Promise<PushDiagnostics> {
  const context = captureMessageCacheContext(session);
  const permission =
    typeof Notification === "undefined" ? "unsupported" : Notification.permission;

  const registration = "serviceWorker" in navigator
    ? await navigator.serviceWorker.getRegistration("/")
    : undefined;
  const subscription = await registration?.pushManager.getSubscription();
  const fingerprint = subscription ? await endpointFingerprint(subscription.endpoint) : null;
  assertMessageContext(context);
  const { serverSubscriptions, presence } = await fetchServerPushState(session);
  assertMessageContext(context);

  return {
    permission,
    swRegistered: Boolean(registration),
    subscriptionExists: Boolean(subscription),
    subscriptionEndpointHost: subscription ? endpointHost(subscription.endpoint) : null,
    subscriptionEndpointFingerprint: fingerprint,
    subscriptionExpiration: subscription?.expirationTime ?? null,
    platform: detectPlatform(),
    isStandalone: isStandalonePwa(),
    serverSubscriptions,
    presence,
  };
}

function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname || "unknown";
  } catch {
    return "unknown";
  }
}

async function endpointFingerprint(endpoint: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const bytes = new TextEncoder().encode(endpoint);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

export function pushNotificationErrorMessage(
  err: unknown,
  t: (key: TranslationKey) => string,
): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message === "ios_not_standalone") return t("settingsPushIosGuideTitle");
  if (message === "permission_denied") return t("settingsPushDenied");
  if (message === "missing_vapid_key") return t("settingsPushMissingConfig");
  if (message === "unsupported") return t("settingsPushUnsupported");
  return t("settingsPushEnableFailed");
}

export function detectPlatform(): PushPlatform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (/android/.test(ua)) return "android";
  if (/macintosh/.test(ua) && navigator.maxTouchPoints > 1) return "ios";
  return "desktop";
}

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

async function ensureServiceWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await registerAppWorker();
  return navigator.serviceWorker.ready;
}

const HEALTH_CHECK_DEBOUNCE_MS = 300_000;
const lastHealthCheckAt = new Map<string, number>();
type PushHealth = "ok" | "resubscribed" | "expired" | "no_subscription" | "disabled";
const pendingHealthChecks = new Map<string, Promise<PushHealth>>();

export async function checkPushSubscriptionHealth(
  session: LocalSession,
  options: { force?: boolean } = {},
): Promise<PushHealth> {
  const context = captureMessageCacheContext(session);
  assertMessageContext(context);
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return "disabled";
  }

  const subscription = await getCurrentPushSubscription();
  assertMessageContext(context);
  if (!subscription) return "no_subscription";
  if (storedPushPreferences(session)?.messagesEnabled === false) return "disabled";

  const healthKey = `${session.family_id}:${session.member_id}:${context.generation}:${context.version}:${subscription.endpoint}`;
  // Android may deliver focus, visibility and online events together. A forced
  // key refresh must still run if a passive lookup has already started.
  const requestKey = (options.force ? "renew:" : "check:") + healthKey;
  const running = pendingHealthChecks.get("renew:" + healthKey) ?? pendingHealthChecks.get(requestKey);
  if (running) return running;
  const previous = lastHealthCheckAt.get(healthKey);
  if (!options.force && !isPushSubscriptionExpired(subscription.expirationTime) &&
      previous && Date.now() - previous < HEALTH_CHECK_DEBOUNCE_MS) {
    return "ok";
  }

  const request = reconcileSubscription(session, subscription, healthKey, !!options.force);
  pendingHealthChecks.set(requestKey, request);
  try {
    return await request;
  } finally {
    pendingHealthChecks.delete(requestKey);
  }
}

async function reconcileSubscription(
  session: LocalSession,
  subscription: PushSubscription,
  healthKey: string,
  force: boolean,
): Promise<PushHealth> {
  const context = captureMessageCacheContext(session);
  if (isPushSubscriptionExpired(subscription.expirationTime)) {
    lastHealthCheckAt.delete(healthKey);
    await savePushSubscriptionStatus(session, subscription.endpoint, false);
    return "expired";
  }

  // The subscribe API is an upsert that clears disabled_at and disabled_reason.
  // Never resurrect a provider rejection or a user's opt-out on focus.
  const current = await lookupServerSubscription(session, subscription.endpoint);
  assertMessageContext(context);
  const prefs = storedPushPreferences(session);
  if (prefs?.messagesEnabled === false || Notification.permission !== "granted" ||
      (current && !messagesEnabled(current))) {
    lastHealthCheckAt.delete(healthKey);
    return "disabled";
  }
  if (!current || force) {
    // A browser subscription is shared by the origin, not by a member.
    // Only sync a rotated endpoint for a member who previously opted in here.
    if (!prefs?.messagesEnabled) return "disabled";
    await savePushSubscription(session, subscription, prefs);
    assertMessageContext(context);
  }
  lastHealthCheckAt.set(healthKey, Date.now());
  if (lastHealthCheckAt.size > 256) lastHealthCheckAt.delete(lastHealthCheckAt.keys().next().value!);
  return force ? "resubscribed" : "ok";
}

async function savePushSubscriptionStatus(
  session: LocalSession,
  endpoint: string,
  enabled: boolean,
): Promise<void> {
  if (!enabled) {
    await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        memberId: session.member_id,
        memberToken: session.member_token,
        endpoint,
      }),
    }).catch(() => undefined);
  }
}

function prefKey(session: LocalSession): string {
  return `${PREF_PREFIX}${session.family_id}:${session.member_id}`;
}

function toNewMessagePushPreferences(
  preferences: PushPreferences,
): PushPreferences {
  return {
    messagesEnabled: preferences.messagesEnabled,
    locationEnabled: preferences.locationEnabled,
    importantEnabled: preferences.importantEnabled,
  };
}

function urlBase64ToArrayBuffer(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray.buffer.slice(0);
}
