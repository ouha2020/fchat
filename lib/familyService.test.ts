import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installLocalSession } from "@/tests/helpers/localSession";
import { makeSession } from "@/tests/helpers/messages";
import { prepareChatHandoff, safeRestoreSession } from "./familyService";
import { captureMessageCacheContext, invalidateMessageCacheContext, messageVersionKey } from "./messageCacheLifecycle";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => ({ getSupabase: () => ({ rpc }) }));
const session = makeSession();
let local: ReturnType<typeof installLocalSession>;
const restore = () => safeRestoreSession(session.member_id, session.member_token, "chat");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", new EventTarget());
  local = installLocalSession(session);
  rpc.mockReset().mockResolvedValue({ data: [] });
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares an outstanding validation but never reuses its success on a later visit", async () => {
  rpc.mockResolvedValueOnce({ data: [session] });
  const [a, b] = await Promise.all([restore(), restore()]);
  expect([a.status, b.status]).toEqual(["valid", "valid"]);
  expect(rpc).toHaveBeenCalledOnce();
  expect((await restore()).status).toBe("expired");
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("permits a single handoff between home and chat", async () => {
  prepareChatHandoff(session, captureMessageCacheContext(session));
  expect((await restore()).status).toBe("valid");
  expect(rpc).not.toHaveBeenCalled();
  expect((await restore()).status).toBe("expired");
});

it.each(["expiry", "generation", "version", "token", "family", "device", "hidden"])(
  "discards the pending redirect after a change to %s", async change => {
    prepareChatHandoff(session, captureMessageCacheContext(session));
    if (change === "expiry") vi.advanceTimersByTime(2_501);
    if (change === "generation") invalidateMessageCacheContext(session);
    if (change === "version") local.data.set(messageVersionKey(session), "changed");
    if (change === "token") local.setSession({ ...session, member_token: "replacement" });
    if (change === "family") local.setSession({ ...session, family_id: "changed" });
    if (change === "device") local.data.set("family-chat:device-id", "changed");
    if (change === "hidden") document.dispatchEvent(new Event("visibilitychange"));
    expect((await restore()).status).toBe("expired");
    expect(rpc).toHaveBeenCalledOnce();
  },
);
