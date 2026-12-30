import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

// Exercise the shipped worker, without registering it or sending an OS notification.
const workerSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
function worker(origin = "https://family.test") {
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  const windows: Array<{ url: string; visibilityState: string; focus: ReturnType<typeof vi.fn>;
    navigate: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }> = [];
  const notifications: Array<{ data: Record<string, unknown>; tag?: string; close: ReturnType<typeof vi.fn> }> = [];
  const skipWaiting = vi.fn();
  const clients = { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async (url: string) => url), claim: vi.fn() };
  const cacheNames = new Set<string>();
  const precached: string[] = [];
  const addAll = vi.fn(async (requests: Request[]) => {
    precached.push(...requests.map(request => new URL(request.url).pathname));
  });
  const runtime = new Map<string, Response>();
  const key = (request: Request | string) => typeof request === "string" ? request : request.url;
  const fetch = vi.fn(async () => new Response("fixture", { headers: { "content-type": "image/webp" } }));
  const caches = {
    match: async (request: Request | string) => runtime.get(key(request)),
    keys: async () => [...cacheNames],
    delete: async (name: string) => cacheNames.delete(name),
    open: async (name: string) => {
      cacheNames.add(name);
      return {
        addAll,
        add: async (request: Request) => precached.push(new URL(request.url).pathname),
        keys: async () => [...runtime.keys()],
        delete: async (name: string) => runtime.delete(name),
        put: async (request: Request, response: Response) => runtime.set(key(request), response),
      };
    },
  };
  class WorkerRequest extends Request {
    constructor(path: string, init?: RequestInit) {
      super(new URL(path, origin), init);
    }
  }
  const registration = { showNotification: vi.fn(async () => undefined), getNotifications: vi.fn(async () => notifications) };
  runInNewContext(workerSource, { URL, Request: WorkerRequest, Response, AbortController, setTimeout, clearTimeout,
    fetch, caches, clients, self: { location: { origin }, clients, registration, skipWaiting,
      addEventListener: (name: string, handler: (event: Record<string, unknown>) => void) => handlers.set(name, handler) } });
  return {
    clients, registration, notifications, cacheNames, precached, skipWaiting, runtime, fetch, addAll,
    async asset(path: string, init?: RequestInit) {
      const request = new WorkerRequest(path, init);
      let reply: Promise<Response> | undefined;
      await this.emit("fetch", { request, respondWith: (pending: Promise<Response>) => { reply = pending; } });
      return reply;
    },
    addWindow(path: string, visibilityState = "visible") {
      const client = { url: new URL(path, origin).href, visibilityState, focus: vi.fn(), navigate: vi.fn(), postMessage: vi.fn() };
      client.focus.mockImplementation(async () => client);
      client.navigate.mockImplementation(async (url: string) => { client.url = url; return client; });
      windows.push(client); return client;
    },
    async emit(name: string, values: Record<string, unknown>) {
      const promises: Promise<unknown>[] = [];
      handlers.get(name)!({ ...values, waitUntil: (pending: Promise<unknown>) => promises.push(pending) });
      await Promise.all(promises);
    },
  };
}

it("requires both offline resources before installing an updated worker", async () => {
  const app = worker();
  app.addAll.mockRejectedValueOnce(new Error("connection interrupted"));
  await expect(app.emit("install", {})).rejects.toThrow("connection interrupted");
  const [requests] = app.addAll.mock.calls[0];
  expect(requests.map(req => new URL(req.url).pathname)).toEqual(["/offline", "/offline-reload.js"]);
});

it("precaches the offline page and active icons, retiring only old worker caches", async () => {
  const app = worker();
  app.cacheNames.add("family-chat-precache-v19");
  app.cacheNames.add("family-chat-runtime-v17");
  app.cacheNames.add("family-chat-media-v3");
  app.cacheNames.add("unrelated");

  await app.emit("install", {});
  expect(app.skipWaiting).not.toHaveBeenCalled();
  expect(app.precached.sort()).toEqual([
    "/apple-icon.png", "/icon.png", "/offline", "/offline-reload.js", "/ui-icons/location.png",
    "/ui-icons/notification-badge.png", "/ui-icons/voice.png",
  ]);
  app.cacheNames.add("family-chat-runtime-v18");
  app.cacheNames.add("family-chat-runtime-v19");
  await app.emit("activate", {});
  expect(app.cacheNames).toEqual(new Set([
    "family-chat-precache-v21", "family-chat-runtime-v19", "family-chat-media-v3", "unrelated",
  ]));
});

describe("public static runtime cache", () => {
  it("serves the offline recovery script from cache using its exact public URL", async () => {
    const app = worker();
    expect((await app.asset("/offline-reload.js"))?.ok).toBe(true);
    expect((await app.asset("/offline-reload.js"))?.ok).toBe(true);
    expect(await app.asset("/offline-reload.js?other=1")).toBeUndefined();
    expect(app.fetch).toHaveBeenCalledOnce();
  });

  const optimized = "/_next/image?url=%2Fwelcome-home-main.webp%3Fv%3Dp14&w=640&q=75";

  it("allows only local public art and bounded optimizer parameters", async () => {
    const app = worker();
    for (const path of ["/xiaoya-poses.webp", "/welcome-home-main.webp?v=p14", optimized]) {
      expect((await app.asset(path))?.ok).toBe(true);
      expect((await app.asset(path))?.ok).toBe(true);
    }
    expect(app.fetch).toHaveBeenCalledTimes(3);
    expect(app.runtime.size).toBe(3);
    for (const path of [
      "/api/media/sign", "/api/upload/image", "/album", "/chat", "/storage/v1/object/sign/photo?token=secret",
      "https://private.test/xiaoya-poses.webp", "/xiaoya-poses.webp?token=private",
      "/_next/image?url=https%3A%2F%2Fprivate.test%2Fimage&w=640&q=75",
      "/_next/image?url=%2Fapi%2Fmedia%2Fsign&w=640&q=75",
      optimized + "&token=private", optimized + "&url=%2Fapi%2Fmember",
      optimized.replace("p14", "p14%26token%3Dprivate"), optimized.replace("640", "bad"),
    ]) expect(await app.asset(path)).toBeUndefined();
    expect(await app.asset(optimized, { method: "POST" })).toBeUndefined();
    expect(await app.asset(optimized, { headers: { Authorization: "fixture" } })).toBeUndefined();
    expect(await worker("http://127.0.0.1:3101").asset(optimized)).toBeUndefined();
    expect(app.fetch).toHaveBeenCalledTimes(3);
  });

  it("skips private or failed responses and serializes FIFO eviction for concurrent fills", async () => {
    const app = worker();
    app.fetch.mockResolvedValueOnce(new Response("private", { headers: { "cache-control": "private, no-store" } }))
      .mockResolvedValueOnce(new Response("error", { status: 403 }))
      .mockResolvedValueOnce(new Response("<html>"));
    await app.asset("/xiaoya-poses.webp");
    await app.asset("/welcome-home-main.webp");
    await app.asset(optimized);
    expect(app.runtime.size).toBe(0);
    const paths = Array.from({ length: 85 }, (_, i) => "/_next/static/chunks/" + i + ".js");
    await Promise.all(paths.map(path => app.asset(path)));
    expect([...app.runtime.keys()].map(url => new URL(url).pathname)).toEqual(paths.slice(-80));
  });
});

describe("shipped Service Worker notification paths", () => {
  it("uses a rotated subscription even with no old subscription and forwards no endpoints", async () => {
    const app = worker();
    const closing = app.addWindow("/chat");
    const settings = app.addWindow("/settings");
    closing.postMessage.mockImplementationOnce(() => { throw new Error("closed"); });
    await app.emit("pushsubscriptionchange", { newSubscription: { endpoint: "https://example.test/rotated" } });
    expect(settings.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "family-chat:subscription-changed" });
  });

  it("reports expiration without passing a retired endpoint to windows", async () => {
    const app = worker();
    const member = app.addWindow("/me");
    await app.emit("pushsubscriptionchange", { oldSubscription: { endpoint: "https://example.test/old" } });
    expect(member.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "family-chat:subscription-expired" });
  });

  it("navigates an existing chat to each different message and forwards only the safe signal", async () => {
    const app = worker(); const client = app.addWindow("/chat");
    for (const messageId of ["first-message", "second-message"]) {
      const close = vi.fn();
      await app.emit("notificationclick", { notification: { close, data: { url: "/chat", familyId: "fixture-family", messageId } } });
      expect(close).toHaveBeenCalledOnce();
      expect(client.url).toBe(`https://family.test/chat?mid=${messageId}`);
      expect(client.postMessage).toHaveBeenLastCalledWith({ type: "family-chat:push-received", familyId: "fixture-family", messageId, openedFromNotification: true });
    }
    expect(client.navigate).toHaveBeenCalledTimes(2);
    expect(client.focus).toHaveBeenCalledTimes(2);
    expect(app.clients.openWindow).not.toHaveBeenCalled();
  });

  it("opens a schedule reminder at the encoded item when no schedule window exists", async () => {
    const app = worker(); app.addWindow("/chat");
    await app.emit("notificationclick", { notification: { close: vi.fn(), data: { type: "schedule-reminder", scheduleItemId: "item / 1" } } });
    expect(app.clients.openWindow).toHaveBeenCalledWith("https://family.test/schedule?item=item%20%2F%201");
  });

  it("forwards the latest target even when an existing window cannot navigate", async () => {
    const app = worker(); const client = app.addWindow("/chat?mid=old");
    client.navigate.mockRejectedValue(new Error("offline"));
    await app.emit("notificationclick", { notification: { close: vi.fn(), data: { messageId: "latest", familyId: "fixture-family" } } });
    expect(client.focus).toHaveBeenCalledOnce();
    expect(client.postMessage).toHaveBeenCalledWith({ type: "family-chat:push-received", familyId: "fixture-family", messageId: "latest", openedFromNotification: true });
  });

  it.each(["message", "schedule-reminder"])("uses a separate Android badge for %s", async type => {
    const app = worker();
    await app.emit("push", { data: { json: () => ({ title: "Family Chat", type }) } });
    expect(app.registration.showNotification).toHaveBeenCalledWith("Family Chat", expect.objectContaining({
      icon: "/icon.png",
      badge: "/ui-icons/notification-badge.png",
    }));
  });

  it("notifies only visible same-origin clients and strips payload extras from the client signal", async () => {
    const app = worker(); const visible = app.addWindow("/chat");
    const hidden = app.addWindow("/chat", "hidden"); const foreign = app.addWindow("https://other.test/chat");
    await app.emit("push", { data: { json: () => ({ title: "家庭聊天", body: "有新消息", familyId: "fixture-family", messageId: "fixture-message", ignored: "fixture-extra" }) } });
    expect(visible.postMessage).toHaveBeenCalledWith({ type: "family-chat:push-received", familyId: "fixture-family", messageId: "fixture-message" });
    expect(hidden.postMessage).not.toHaveBeenCalled(); expect(foreign.postMessage).not.toHaveBeenCalled();
    expect(app.registration.showNotification).toHaveBeenCalledOnce();
  });

  it("passes a clicked occurrence to resident notes without navigating an editor away", async () => {
    const app = worker();
    const page = app.addWindow("/notes?inbox=1");
    const noteId = "10000000-0000-4000-8000-000000000001";
    const data = { type: "note-complete", familyId: "A", url: "/notes?item=" + noteId };
    await app.emit("notificationclick", { notification: { close: vi.fn(), data } });
    expect(page.navigate).not.toHaveBeenCalled();
    expect(page.postMessage).toHaveBeenCalledWith({
      type: "family-chat:notes-changed", familyId: "A", noteId, openedFromNotification: true,
    });
    await app.emit("notificationclick", { notification: {
      close: vi.fn(), data: { ...data, url: "https://example.invalid" + data.url },
    } });
    expect(page.postMessage).toHaveBeenCalledOnce();
    expect(app.clients.openWindow).not.toHaveBeenCalled();
  });

  it("limits chat cleanup to the requested family and leaves notes and schedule reminders intact", async () => {
    const app = worker();
    const chat = { data: { familyId: "A", messageId: "m" }, close: vi.fn() };
    const other = { data: { familyId: "B", messageId: "m" }, close: vi.fn() };
    const schedule = { data: { familyId: "A", type: "schedule-reminder", scheduleItemId: "i" }, close: vi.fn() };
    const note = { data: { familyId: "A", type: "note-complete" }, tag: "note-m", close: vi.fn() };
    app.notifications.push(chat, other, schedule, note);
    await app.emit("message", { data: { type: "family-chat:close-notifications", familyId: "A", closeAllForFamily: true } });
    expect(note.close).not.toHaveBeenCalled();
    expect(chat.close).toHaveBeenCalledOnce(); expect(other.close).not.toHaveBeenCalled(); expect(schedule.close).not.toHaveBeenCalled();
  });
});
