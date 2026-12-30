const PRECACHE = "family-chat-precache-v21";
const RUNTIME = "family-chat-runtime-v19";

const MAX_RUNTIME_ENTRIES = 80;
const PUBLIC_ART = new Set([
  "/xiaoya-poses.webp",
  "/welcome-home-main.webp",
  "/welcome-home-main.webp?v=p14",
]);
let runtimeWrites = Promise.resolve();

const PUSH_RECEIVED = "family-chat:push-received";
const SCHEDULE_REMINDER_RECEIVED = "family-chat:schedule-reminder";
const CLOSE_NOTIFICATIONS = "family-chat:close-notifications";
// Android tints the badge's alpha mask. The full-color app icon is opaque.
const NOTIFICATION_BADGE = "/ui-icons/notification-badge.png";

const OFFLINE_URLS = ["/offline", "/offline-reload.js"];
const ICON_URLS = [
  "/icon.png",
  "/apple-icon.png",
  NOTIFICATION_BADGE,
  "/ui-icons/location.png",
  "/ui-icons/voice.png",
];

// Let updates wait until the last old tab closes. Immediately taking over
// would mix versions and could trigger reload handlers in older clients.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PRECACHE)
      .then((cache) => {
        const reload = (url) => new Request(url, { cache: "reload" });
        // Keep the previous worker if either half of offline recovery fails.
        return Promise.all([
          cache.addAll(OFFLINE_URLS.map(reload)),
          Promise.allSettled(ICON_URLS.map((url) => cache.add(reload(url)))),
        ]);
      }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // Media caches have their own lifecycle in lib/mediaCacheStore.ts.
            .filter((key) => /^family-chat-(precache|runtime)-v\d+$/.test(key))
            .filter((key) => key !== PRECACHE && key !== RUNTIME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") ||
      request.headers.has("authorization") || request.headers.has("range")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (isStaticAsset(url)) {
    const result = cacheFirst(request);
    event.respondWith(result.then(({ response }) => response));
    // Let the browser display the asset before the bounded write completes.
    event.waitUntil(result.then(({ stored }) => stored).catch(() => undefined));
  }
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(syncSubscriptionChange(event));
});

async function syncSubscriptionChange(event) {
  let subscription = event.newSubscription;
  if (!subscription && event.oldSubscription?.options && self.Notification?.permission === "granted") {
    try {
      subscription = await self.registration.pushManager.subscribe(event.oldSubscription.options);
    } catch {
      // A revoked subscription may require an explicit user action in settings.
    }
  }
  const type = subscription ? "family-chat:subscription-changed" : "family-chat:subscription-expired";
  for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
    try {
      client.postMessage({ type });
    } catch {
      // Continue notifying other windows if one has closed.
    }
  }
}

self.addEventListener("push", (event) => {
  const data = readPushData(event);
  const title = data.title || "\u5bb6\u5ead\u804a\u5929";
  const options = {
    body: data.body || "\u6709\u65b0\u6d88\u606f",
    icon: "/icon.png",
    badge: NOTIFICATION_BADGE,
    tag: data.tag || "family-chat",
    renotify: false,
    data: {
      type: data.type || "message",
      url: data.url || "/chat",
      familyId: data.familyId || null,
      messageId: data.messageId || null,
      scheduleItemId: data.scheduleItemId || null,
    },
  };

  event.waitUntil(deliverPushAndNotify(title, options));
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== CLOSE_NOTIFICATIONS) return;
  event.waitUntil(closeNotifications(data));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const baseUrl = data.url || "/chat";
  const messageId = data.messageId || null;
  const scheduleItemId = data.scheduleItemId || null;
  const familyId = data.familyId || null;
  const isScheduleReminder =
    data.type === "schedule-reminder" || Boolean(scheduleItemId);
  const targetUrl = isScheduleReminder
    ? scheduleItemId
      ? `/schedule?item=${encodeURIComponent(scheduleItemId)}`
      : baseUrl || "/schedule"
    : messageId
    ? `${baseUrl}?mid=${encodeURIComponent(messageId)}`
    : baseUrl;
  const absoluteUrl = new URL(targetUrl, self.location.origin).href;
  const targetPath = new URL(targetUrl, self.location.origin).pathname;
  const noteTarget = data.type === "note-complete" ? new URL(absoluteUrl) : null;
  const noteId = noteTarget?.origin === self.location.origin && targetPath === "/notes"
    ? noteTarget.searchParams.get("item") : null;
  if (noteTarget && (!familyId || !noteId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(noteId))) return;

  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          try {
            const clientUrl = new URL(client.url);
            if (
              clientUrl.origin === self.location.origin &&
              clientUrl.pathname === targetPath &&
              "focus" in client
            ) {
              if (noteId) {
                // Never navigate an existing editor away from its unsaved draft.
                const target = (await client.focus()) || client;
                const accepted = await postNoteClick(target, familyId, noteId);
                if (accepted) return target;
                continue;
              }
              let targetClient = client;
              if ("navigate" in client && client.url !== absoluteUrl) {
                targetClient =
                  (await client.navigate(absoluteUrl).catch(() => client)) ||
                  client;
              }
              const focusedClient = await targetClient.focus();
              focusedClient.postMessage(
                buildClientPushMessage({
                  isScheduleReminder,
                  isNote: data.type === "note-complete",
                  familyId,
                  messageId,
                  scheduleItemId,
                  openedFromNotification: true,
                }),
              );
              return focusedClient;
            }
          } catch {
            // ignore
          }
        }
        if (clients.openWindow) {
          return clients.openWindow(absoluteUrl);
        }
        return undefined;
      }),
  );
});

function postNoteClick(client, familyId, noteId) {
  const message = { type: "family-chat:notes-changed", familyId, noteId, openedFromNotification: true };
  if (typeof MessageChannel === "undefined") {
    client.postMessage(message);
    return Promise.resolve(true);
  }
  // An old or still loading page may not handle clicks. Let openWindow use the deep link.
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = accepted => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(accepted);
    };
    const timer = setTimeout(() => finish(false), 1100);
    channel.port1.onmessage = event => finish(event.data === true);
    client.postMessage(message, [channel.port2]);
  });
}

function readPushData(event) {
  try {
    return event.data ? event.data.json() : {};
  } catch {
    return {};
  }
}

function isStaticAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/_next/static/")) {
    return !isLocalDevelopmentUrl(url) && !url.search;
  }
  if (url.pathname === "/_next/image") {
    // An optimizer URL can wrap a private or even cross-origin source.
    // Accept exactly one local public source and two numeric parameters.
    const params = url.searchParams;
    return !isLocalDevelopmentUrl(url) && [...params].length === 3 &&
      PUBLIC_ART.has(params.get("url")) &&
      /^[1-9]\d{0,3}$/.test(params.get("w")) &&
      /^(?:[1-9]\d?|100)$/.test(params.get("q"));
  }
  if (url.pathname === "/offline-reload.js" && !url.search) return true;
  if (PUBLIC_ART.has(url.pathname + url.search)) return true;
  if (url.pathname === "/icon.png" || url.pathname === "/apple-icon.png") {
    return !url.search || /^\?[a-zA-Z0-9._-]+$/.test(url.search);
  }
  return !url.search && (
    /^\/ui-icons\/[a-zA-Z0-9_-]+\.(?:png|webp|svg)$/.test(url.pathname) ||
    url.pathname === "/manifest.webmanifest"
  );
}

function isLocalDevelopmentUrl(url) {
  return (
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]" || url.hostname === "::1"
  );
}

async function networkFirstNavigation(request) {
  // Timeouts matter as much as the retry: on a broken connection path
  // (stale VPN tunnel, blackholed QUIC session) fetch can hang for minutes
  // without rejecting, leaving the user staring at a blank page. Abort and
  // fall back instead — the offline page keeps probing and recovers itself.
  try {
    return await fetchWithTimeout(request.clone(), 12000);
  } catch {
    // Transient failures (Wi-Fi/cellular handoff, VPN wake-up) usually
    // recover within moments — retry once before surfacing the offline page.
    try {
      await sleep(600);
      return await fetchWithTimeout(request, 8000);
    } catch {
      return (
        (await caches.match("/offline")) ||
        new Response("Offline", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        })
      );
    }
  }
}

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => {
    clearTimeout(timer);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cacheFirst(request) {
  // Next adds a content query to these two generated icons. Their
  // unversioned forms are already in this worker's versioned precache.
  const url = new URL(request.url);
  const isIcon = url.pathname === "/icon.png" || url.pathname === "/apple-icon.png";
  const key = isIcon ? url.pathname : request;
  const cached = await caches.match(key).catch(() => undefined);
  if (cached) return { response: cached };

  const response = await fetch(request);
  if (response.status !== 200 || response.redirected ||
      /private|no-store/i.test(response.headers.get("cache-control") || "") ||
      (url.pathname === "/_next/image" && !response.headers.get("content-type")?.startsWith("image/"))) {
    return { response };
  }

  // Serialize writes so concurrent chunks cannot race the FIFO limit. Media
  // and offline precaches have independent eviction and identity policies.
  const copy = response.clone();
  runtimeWrites = runtimeWrites.then(async () => {
    const cache = await caches.open(RUNTIME);
    await cache.put(key, copy);
    const entries = await cache.keys();
    const excess = entries.length - MAX_RUNTIME_ENTRIES;
    if (excess > 0) await Promise.all(entries.slice(0, excess).map(entry => cache.delete(entry)));
  }).catch(() => undefined);
  return { response, stored: runtimeWrites };
}

async function deliverPushAndNotify(title, options) {
  // Every delivered Web Push must produce a user-visible notification.
  // Routing to a closing window must never delay or cancel that request.
  await Promise.all([
    self.registration.showNotification(title, options),
    forwardPushToWindows(options.data).catch(() => undefined),
  ]);
}

async function forwardPushToWindows(data) {
  const message = buildClientPushMessage({
    isScheduleReminder: data.type === "schedule-reminder",
    isNote: data.type === "note-complete",
    familyId: data.familyId,
    messageId: data.messageId,
    scheduleItemId: data.scheduleItemId,
  });
  for (const client of await getVisibleAppWindowClients()) {
    try {
      client.postMessage(message);
    } catch {
      // This window closed after matchAll. Other windows may still be open.
    }
  }
}

async function closeNotifications(data) {
  if (typeof self.registration.getNotifications !== "function") return;

  const familyId = data.familyId ? String(data.familyId) : null;
  const messageIds = Array.isArray(data.messageIds)
    ? data.messageIds.filter(Boolean).map(String)
    : [];
  const messageIdSet = new Set(messageIds);
  const closeAllForFamily = data.closeAllForFamily === true;

  if (!familyId && messageIdSet.size === 0) return;
  if (!closeAllForFamily && messageIdSet.size === 0) return;

  try {
    const notifications = await self.registration.getNotifications();
    notifications.forEach((notification) => {
      if (
        shouldCloseChatNotification(notification, {
          familyId,
          messageIdSet,
          closeAllForFamily,
        })
      ) {
        notification.close();
      }
    });
  } catch {
    // Notification cleanup is best-effort; never break the app flow.
  }
}

function shouldCloseChatNotification(
  notification,
  { familyId, messageIdSet, closeAllForFamily },
) {
  const data = notification.data || {};
  const notificationFamilyId = data.familyId ? String(data.familyId) : null;
  const isScheduleReminder =
    data.type === "schedule-reminder" || Boolean(data.scheduleItemId);

  if (isScheduleReminder || data.type === "note-complete") return false;
  if (familyId && notificationFamilyId !== familyId) return false;

  if (closeAllForFamily) return true;

  const notificationMessageId = data.messageId ? String(data.messageId) : null;
  if (notificationMessageId && messageIdSet.has(notificationMessageId)) {
    return true;
  }

  const tag = notification.tag || "";
  for (const messageId of messageIdSet) {
    if (tag.includes(messageId)) return true;
  }

  return false;
}

function buildClientPushMessage({
  isScheduleReminder,
  isNote,
  familyId,
  messageId,
  scheduleItemId,
  openedFromNotification = false,
}) {
  if (isNote) return { type: "family-chat:notes-changed", familyId };
  if (isScheduleReminder) {
    return {
      type: SCHEDULE_REMINDER_RECEIVED,
      familyId,
      scheduleItemId,
      ...(openedFromNotification ? { openedFromNotification: true } : {}),
    };
  }
  return {
    type: PUSH_RECEIVED,
    familyId,
    messageId,
    ...(openedFromNotification ? { openedFromNotification: true } : {}),
  };
}

async function getVisibleAppWindowClients() {
  const clientList = await clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  return clientList.filter((client) => {
    if (client.visibilityState !== "visible") return false;
    try {
      const clientUrl = new URL(client.url);
      return clientUrl.origin === self.location.origin;
    } catch {
      return false;
    }
  });
}
