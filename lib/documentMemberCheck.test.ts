import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EntryPath } from "./documentMemberCheck";
import { installLocalSession } from "@/tests/helpers/localSession";
import { makeSession } from "@/tests/helpers/messages";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => ({ getSupabase: () => ({ rpc }) }));
vi.mock("./supabaseConfig", () => ({ isSupabaseConfigured: () => true }));

const session = makeSession();
let local: ReturnType<typeof installLocalSession>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  local = installLocalSession(session);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: local.localStorage }));
  vi.stubGlobal("localStorage", local.localStorage);
  vi.stubGlobal("location", { pathname: "/chat" });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  rpc.mockReset().mockResolvedValue({ data: [] });
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function start() {
  const hook = await import("../instrumentation-client");
  await vi.dynamicImportSettled();
  return hook;
}

async function enter(path: EntryPath = "/chat") {
  const { captureMessageCacheContext } = await import("./messageCacheLifecycle");
  const { restoreEntryMember } = await import("./documentMemberCheck");
  return restoreEntryMember(path, session, captureMessageCacheContext(session));
}

it.each(["/", "/chat", "/schedule", "/album", "/me", "/members"] as const)("validates %s before mount only once and never reuses a previous visit", async path => {
  location.pathname = path;
  rpc.mockResolvedValueOnce({ data: [session] });
  await start();
  expect(rpc).toHaveBeenCalledOnce();
  expect(rpc.mock.calls[0][0]).toBe("validate_member");
  expect((await enter(path)).status).toBe("valid");
  expect(rpc).toHaveBeenCalledOnce();
  expect((await enter(path)).status).toBe("expired");
  expect(rpc).toHaveBeenCalledTimes(2);
});

it.each(["guest", "other page", "settings redirect", "background", "offline", "invalid storage", "unavailable storage", "already mounted"])(
  "skips the early request for %s", async reason => {
    if (reason === "guest") local.setSession(null);
    if (reason === "offline") vi.stubGlobal("navigator", { onLine: false });
    if (reason === "other page") location.pathname = "/login";
    if (reason === "settings redirect") location.pathname = "/settings";
    if (reason === "background") Object.assign(document, { visibilityState: "hidden" });
    if (reason === "invalid storage") local.data.set("family-chat:session", "{}");
    if (reason === "unavailable storage") local.localStorage.getItem.mockImplementation(() => { throw Error("disabled"); });
    if (reason === "already mounted") { await enter(); rpc.mockClear(); }
    await start();
    expect(rpc).not.toHaveBeenCalled();
  },
);

it.each(["expiry", "generation", "version", "token", "family", "member", "device", "visibilitychange",
  "pagehide", "popstate", "offline", "navigation", "logout", "different path"])(
  "discards the initial response after %s", async reason => {
    rpc.mockResolvedValueOnce({ data: [session] });
    const hook = await start();
    expect(rpc).toHaveBeenCalledOnce();
    const { invalidateMessageCacheContext, messageVersionKey } = await import("./messageCacheLifecycle");
    if (reason === "expiry") vi.advanceTimersByTime(2501);
    if (reason === "generation") invalidateMessageCacheContext(session);
    if (reason === "version") local.data.set(messageVersionKey(session), "replaced");
    if (reason === "token") local.setSession({ ...session, member_token: "changed" });
    if (reason === "family") local.setSession({ ...session, family_id: "other" });
    if (reason === "member") local.setSession({ ...session, member_id: "other" });
    if (reason === "device") local.data.set("family-chat:device-id", "changed");
    if (reason === "visibilitychange") document.dispatchEvent(new Event(reason));
    if (reason === "pagehide" || reason === "popstate" || reason === "offline") window.dispatchEvent(new Event(reason));
    if (reason === "navigation") hook.onRouterTransitionStart();
    if (reason === "logout") {
      local.setSession(null);
      window.dispatchEvent(new Event("storage"));
      local.setSession(session);
    }
    if (reason === "different path") location.pathname = "/";
    expect((await enter(reason === "different path" ? "/" : "/chat")).status).toBe("expired");
    expect(rpc).toHaveBeenCalledTimes(2);
  },
);

it("does not share an unfinished early request with a later navigation", async () => {
  let finish!: () => void;
  rpc.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ data: [session] }); }));
  const hook = await start();
  hook.onRouterTransitionStart();
  const next = enter();
  await vi.dynamicImportSettled();
  expect(rpc).toHaveBeenCalledTimes(2);
  finish();
  expect((await next).status).toBe("expired");
});

it("preserves recoverable errors for the page and validates again on retry", async () => {
  rpc.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce({ data: [session] });
  await start();
  expect((await enter()).status).toBe("recoverable_error");
  expect((await enter()).status).toBe("valid");
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("does not consume an album check when navigating to the profile", async () => {
  location.pathname = "/album";
  rpc.mockResolvedValueOnce({ data: [session] });
  await start();
  location.pathname = "/me";
  expect((await enter("/me")).status).toBe("expired");
  expect(rpc).toHaveBeenCalledTimes(2);
});
