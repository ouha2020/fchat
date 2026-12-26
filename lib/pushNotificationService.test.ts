import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalSession } from "@/lib/authLocal";
import { summarizePushEndpoint } from "@/lib/pushEndpointServer";
import {
  checkPushSubscriptionHealth, currentPushEndpoint, DEFAULT_PUSH_PREFERENCES,
  fetchPushDiagnostics, isPushReady, requestMessagePush, resolveChatPushState, savePushPreferences, subscribeToPush, unsubscribePush,
} from "@/lib/pushNotificationService";
import { installLocalSession } from "@/tests/helpers/localSession";

const session: LocalSession = {
  family_id: "11111111-1111-4111-8111-111111111111",
  family_name: "Home",
  family_code: "ABC123",
  member_id: "22222222-2222-4222-8222-222222222222",
  member_token: "member-token",
  nickname: "Member",
  role: "father",
  is_admin: false,
};

let local: ReturnType<typeof installLocalSession>;
beforeEach(() => { local = installLocalSession(session); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("immediate message notification", () => {
  it.each(["offline", "gateway", "server error"])("tries only once more on %s", async reason => {
    vi.useFakeTimers();
    const send = vi.fn().mockRejectedValue(new Error("offline"));
    if (reason !== "offline") send.mockResolvedValueOnce(Response.json({ ok: false }, {
      status: reason === "gateway" ? 502 : 200,
    }));
    vi.stubGlobal("fetch", send);
    requestMessagePush(session, "message");
    await vi.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).toHaveBeenCalledTimes(2);
    const [[firstUrl, { signal: first, ...initial }], [retryUrl, { signal: second, ...retry }]] = send.mock.calls;
    expect([retryUrl, retry]).toEqual([firstUrl, initial]);
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).toBeInstanceOf(AbortSignal);
    expect(second).not.toBe(first);
    expect(send.mock.calls[1][1].keepalive).toBe(true);
  });

  it("aborts a stalled attempt and retries once with a live signal", async () => {
    vi.useFakeTimers();
    const send = vi.fn((_url: string, { signal }: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }));
    vi.stubGlobal("fetch", send);
    requestMessagePush(session, "message");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1].signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send.mock.calls[1][1].signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send.mock.calls[1][1].signal?.aborted).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(["logout", "forbidden", "queued"])("does not retry after %s", async reason => {
    vi.useFakeTimers();
    const send = vi.fn().mockResolvedValue(Response.json({ ok: reason === "queued", failed: 1 }, {
      status: reason === "forbidden" ? 403 : 200,
    }));
    vi.stubGlobal("fetch", send);
    requestMessagePush(session, "message");
    if (reason === "logout") local.setSession(null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).toHaveBeenCalledOnce();
  });
});

function androidPush(expirationTime: number | null = null) {
  const endpoint = "https://push.example.test/current";
  const unsubscribe = vi.fn().mockResolvedValue(true);
  const old = { endpoint, expirationTime, unsubscribe, toJSON: () => ({ endpoint }) };
  const fresh = { endpoint: endpoint + "-renewed", expirationTime: null, toJSON: () => ({ endpoint: endpoint + "-renewed" }) };
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(old),
    subscribe: vi.fn().mockResolvedValue(fresh),
  };
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "AQID");
  vi.stubGlobal("Notification", { permission: "granted", requestPermission: async () => "granted" });
  Object.assign(window, { matchMedia: () => ({ matches: false }), PushManager: class {}, atob });
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 (Linux; Android 15)",
    serviceWorker: { getRegistration: async () => ({ pushManager }) },
  });
  const disabled = {
    ...summarizePushEndpoint(endpoint), enabled: false, messages_enabled: true,
    disabled_at: "2026-01-01T00:00:00Z", disabled_reason: "gone",
  };
  const fetcher = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async url =>
    url === "/api/push/diagnostics"
      ? Response.json({ ok: true, subscriptions: [disabled] })
      : Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetcher);
  return { old, fresh, pushManager, fetcher, disabled, unsubscribe };
}

describe("push subscription health", () => {
  it("keeps diagnostics credentials out of the URL and disables HTTP caching", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ok: true, subscriptions: [], presence: null }));
    vi.stubGlobal("fetch", fetcher);
    vi.stubGlobal("navigator", { userAgent: "test" });
    Object.assign(window, { matchMedia: () => ({ matches: false }) });
    await fetchPushDiagnostics(session);
    expect(fetcher).toHaveBeenCalledWith("/api/push/diagnostics", expect.objectContaining({
      method: "POST", cache: "no-store", body: JSON.stringify({ memberId: session.member_id, memberToken: session.member_token }),
    }));
  });
  it.each(["gone", "user_unsubscribed"])("does not reactivate a %s endpoint on resume", async reason => {
    const { disabled, fetcher, pushManager, unsubscribe } = androidPush();
    disabled.disabled_reason = reason;
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    await checkPushSubscriptionHealth(session, { force: true });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/push/diagnostics"]);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it.each([null, 1])("replaces a gone or expired subscription on explicit enable (%s)", async expiry => {
    const { fresh, fetcher, pushManager, unsubscribe } = androidPush(expiry);
    await subscribeToPush(session, DEFAULT_PUSH_PREFERENCES);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
    const saves = fetcher.mock.calls.filter(([url]) => url === "/api/push/subscribe");
    expect(saves).toHaveLength(1);
    expect(JSON.parse(String(saves[0][1].body)).subscription.endpoint).toBe(fresh.endpoint);
  });

  it("reports failed diagnostics instead of pretending the server has no subscriptions", async () => {
    const { fetcher } = androidPush();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(fetchPushDiagnostics(session)).rejects.toThrow();
  });

  it("does not disable other devices when the local subscription disappears", async () => {
    const { fetcher, pushManager } = androidPush();
    pushManager.getSubscription.mockResolvedValueOnce(null);
    await unsubscribePush(session);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("only reports a matching, enabled, unexpired subscription with permission as ready", async () => {
    const { disabled, fetcher } = androidPush();
    const active = { ...disabled, enabled: true, disabled_at: null, disabled_reason: null };
    const other = { ...active, endpointFingerprint: "other", last_notified_at: "2026-01-02T00:00:00Z" };
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, subscriptions: [other, disabled] }));
    const diagnostics = await fetchPushDiagnostics(session);
    expect(currentPushEndpoint(diagnostics)).toEqual(disabled);
    expect(isPushReady(diagnostics)).toBe(false);
    const ready = { ...diagnostics, serverSubscriptions: [{ ...diagnostics.serverSubscriptions[1], ...active }] };
    expect(isPushReady(ready)).toBe(true);
    expect(isPushReady({ ...ready, permission: "denied" })).toBe(false);
    expect(isPushReady({ ...ready, subscriptionExpiration: 1 })).toBe(false);
    expect(isPushReady({ ...ready, serverSubscriptions: [{ ...ready.serverSubscriptions[0], messages_enabled: false }] })).toBe(false);
  });

  it("never reuses the rejected endpoint if the browser cannot replace it", async () => {
    const { old, fetcher, pushManager } = androidPush();
    pushManager.subscribe.mockResolvedValueOnce(old);
    await expect(subscribeToPush(session, DEFAULT_PUSH_PREFERENCES)).rejects.toThrow("push_subscribe_failed");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/push/diagnostics"]);
  });

  it("does not attach a shared browser subscription to another member by default", async () => {
    const { fetcher } = androidPush();
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, subscriptions: [] }));
    await expect(checkPushSubscriptionHealth(session)).resolves.toBe("disabled");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("coalesces simultaneous resume checks for one opted-in device and retries after failure", async () => {
    const { fetcher } = androidPush();
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    let offline = true;
    fetcher.mockImplementation(async url => {
      if (offline) throw new Error("offline");
      return Response.json(url === "/api/push/diagnostics" ? { ok: true, subscriptions: [] } : { ok: true });
    });
    const wake = () => Promise.allSettled(Array.from({ length: 3 }, () => checkPushSubscriptionHealth(session)));
    expect((await wake()).every(result => result.status === "rejected")).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    offline = false;
    expect((await wake()).every(result => result.status === "fulfilled" && result.value === "ok")).toBe(true);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/push/diagnostics", "/api/push/diagnostics", "/api/push/subscribe",
    ]);
  });

  it("manual stop overrides cached health even when the browser retains the endpoint", async () => {
    const { fetcher, disabled, unsubscribe } = androidPush();
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, subscriptions: [
      { ...disabled, enabled: true, disabled_at: null, disabled_reason: null },
    ] }));
    await expect(checkPushSubscriptionHealth(session)).resolves.toBe("ok");
    unsubscribe.mockRejectedValueOnce(new Error("local browser failure"));
    await unsubscribePush(session);
    await expect(checkPushSubscriptionHealth(session)).resolves.toBe("disabled");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/push/diagnostics", "/api/push/unsubscribe"]);
  });

  it("a full device cannot prevent stopping or leave an old opt-in for automatic registration", async () => {
    const { fetcher, unsubscribe, pushManager, fresh } = androidPush();
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    local.localStorage.setItem.mockImplementation(() => { throw new Error("QuotaExceededError"); });
    await unsubscribePush(session);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    pushManager.getSubscription.mockResolvedValueOnce(fresh);
    await expect(checkPushSubscriptionHealth(session, { force: true })).resolves.toBe("disabled");
    expect(fetcher.mock.calls.some(([url]) => url === "/api/push/subscribe")).toBe(false);
  });

  it("does not request permission or auto-enable after a manual stop, even if the endpoint rotates", async () => {
    const { fetcher, pushManager, fresh } = androidPush();
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    await unsubscribePush(session);
    pushManager.getSubscription.mockResolvedValueOnce(fresh);
    await expect(checkPushSubscriptionHealth(session, { force: true })).resolves.toBe("disabled");
    expect(fetcher.mock.calls.some(([url]) => url === "/api/push/subscribe")).toBe(false);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("leaves the existing browser subscription intact if diagnostics fail during renewal", async () => {
    const { fetcher, unsubscribe, pushManager } = androidPush();
    fetcher.mockRejectedValueOnce(new Error("offline"));
    await expect(subscribeToPush(session, DEFAULT_PUSH_PREFERENCES)).rejects.toThrow("offline");
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("stops before replacing a subscription if the identity changed during diagnostics", async () => {
    const { fetcher, unsubscribe, disabled } = androidPush();
    fetcher.mockImplementationOnce(async () => {
      local.setSession({ ...session, member_id: "another-member" });
      return Response.json({ ok: true, subscriptions: [disabled] });
    });
    await expect(subscribeToPush(session, DEFAULT_PUSH_PREFERENCES)).rejects.toThrow("message_operation_cancelled");
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("retries immediately when saving a rotated subscription fails and throttles after success", async () => {
    const { fetcher } = androidPush();
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    let writes = 0;
    fetcher.mockImplementation(async url => {
      if (url === "/api/push/diagnostics") return Response.json({ ok: true, subscriptions: [] });
      if (++writes === 1) throw new Error("offline");
      return Response.json({ ok: true });
    });

    await expect(checkPushSubscriptionHealth(session)).rejects.toThrow("offline");
    await expect(checkPushSubscriptionHealth(session)).resolves.toBe("ok");
    await expect(checkPushSubscriptionHealth(session)).resolves.toBe("ok");
    expect(writes).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("does not unsubscribe a new identity after a delayed old browser lookup", async () => {
    let finish!: (registration: unknown) => void;
    const unsubscribe = vi.fn(); const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: () => new Promise((resolve) => { finish = resolve; }) } });
    const result = unsubscribePush(session);
    local.setSession({ ...session, member_id: "another-member" });
    finish({ pushManager: { getSubscription: async () => ({ endpoint: "https://push.example.test/fixture", unsubscribe }) } });
    await expect(result).rejects.toThrow("message_operation_cancelled");
    expect(fetcher).not.toHaveBeenCalled(); expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("reports a failed server unsubscribe instead of claiming Push was disabled", async () => {
    const unsubscribe = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 500 })));
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => ({
      pushManager: { getSubscription: async () => ({ endpoint: "https://push.example.test/fixture", unsubscribe }) },
    }) } });
    await expect(unsubscribePush(session)).rejects.toThrow("push_unsubscribe_failed");
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("waits for an installing Service Worker to become active before subscribing", async () => {
    const fresh = { endpoint: "https://push.example.test/fresh", expirationTime: null, toJSON: () => ({ endpoint: "https://push.example.test/fresh" }) };
    const installingManager = { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn() };
    const activeManager = { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn().mockResolvedValue(fresh) };
    let markReady!: (reg: { active: object; pushManager: typeof activeManager }) => void;
    const ready = new Promise<{ active: object; pushManager: typeof activeManager }>((resolve) => {
      markReady = resolve;
    });
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "AQID");
    vi.stubGlobal("Notification", { permission: "granted", requestPermission: async () => "granted" });
    Object.assign(window, { matchMedia: () => ({ matches: false }), PushManager: class {}, atob });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 15)",
      serviceWorker: {
        getRegistration: async () => ({ installing: {}, active: null, waiting: null, pushManager: installingManager }),
        ready,
      },
    });
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);

    const pending = subscribeToPush(session, DEFAULT_PUSH_PREFERENCES);
    await Promise.resolve();
    expect(installingManager.subscribe).not.toHaveBeenCalled();
    markReady({ active: {}, pushManager: activeManager });
    await pending;
    expect(activeManager.subscribe).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith("/api/push/subscribe", expect.objectContaining({ method: "POST" }));
  });

  it("resolves chat push state across default, denied, stopped, gone, reassigned, unsaved, and active states", async () => {
    const { fetcher, disabled, pushManager } = androidPush();
    // default permission: actionable without any network request
    vi.stubGlobal("Notification", { permission: "default", requestPermission: async () => "default" });
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: true });
    expect(fetcher).not.toHaveBeenCalled();

    // denied permission: hidden without network request
    vi.stubGlobal("Notification", { permission: "denied", requestPermission: async () => "denied" });
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: false });
    expect(fetcher).not.toHaveBeenCalled();

    // granted + gone subscription: actionable
    vi.stubGlobal("Notification", { permission: "granted", requestPermission: async () => "granted" });
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: true });

    // granted + endpoint_reassigned subscription: actionable
    fetcher.mockResolvedValueOnce(Response.json({
      ok: true,
      subscriptions: [{ ...disabled, disabled_reason: "endpoint_reassigned" }],
    }));
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: true });

    // granted + unsaved endpoint without opt-in prefs: actionable
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, subscriptions: [] }));
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: true });

    // granted + active subscription: enabled and hidden
    savePushPreferences(session, DEFAULT_PUSH_PREFERENCES);
    fetcher.mockResolvedValueOnce(Response.json({
      ok: true,
      subscriptions: [{ ...disabled, enabled: true, disabled_at: null, disabled_reason: null }],
    }));
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: true, canEnable: false });

    // granted + no local subscription: actionable
    pushManager.getSubscription.mockResolvedValueOnce(null);
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: true });

    // after manual unsubscribe: hidden
    await unsubscribePush(session);
    const beforeCalls = fetcher.mock.calls.length;
    await expect(resolveChatPushState(session)).resolves.toEqual({ enabled: false, canEnable: false });
    expect(fetcher.mock.calls.length).toBe(beforeCalls);
  });
});
