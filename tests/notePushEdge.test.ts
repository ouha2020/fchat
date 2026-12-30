import { describe, expect, it, vi } from "vitest";
import { edgeHandler, fixture } from "./helpers/pushDelivery";

const endpoint = "https://fcm.googleapis.com/fixture";
const lease = { family_id: "home", member_id: "child", note_id: "checklist", claimed_at: "2026-12-27T10:00:00Z" };
const delivered = { ok: true, claimed: 1, sent: 1, skipped: 0, retry: 0 };
const skipped = { ...delivered, sent: 0, skipped: 1 };

function setup() {
  const state = fixture();
  state.subscriptions[0].endpoint = endpoint;
  state.recipients.length = 0;
  const completion = { ...lease, active: true, read_at: null, pushed_at: null };
  state.completions.push(completion);
  const claim = vi.spyOn(state.db, "rpc").mockReturnValueOnce({ data: [lease], error: null });
  const handler = edgeHandler("message-push", state, { PUSH_FLUSH_SECRET: "fixture" });
  async function run(mode = "flush") {
    const response = await handler(new Request("https://fixture.invalid/message-push?mode=" + mode, {
      method: "POST", headers: { "x-cron-secret": "fixture" },
    }));
    expect(response.headers.get("x-hometree-task")).toBe("message-push-" + mode);
    return { status: response.status, body: await response.json() };
  }
  return { state, completion, claim, run };
}

describe("message-push scheduled completion delivery", () => {
  it("claims independently of pending chats, sends only the safe summary and respects an empty next claim", async () => {
    const { state, completion, claim, run } = setup();
    expect(await run()).toEqual({ status: 200, body: {
      ok: true, scanned: 0, sent: 0, skipped: 0, gone: 0, failed: 0, notes: delivered,
    } });
    expect(claim).toHaveBeenCalledWith("claim_note_push", { p_note_id: null, p_actor_id: null });
    expect(completion.pushed_at).toEqual(expect.any(String));
    const [subscription, payload, options] = state.sendNotification.mock.calls[0];
    expect(subscription).toEqual({ endpoint, keys: { auth: "fixture", p256dh: "fixture" } });
    expect(JSON.parse(payload)).toEqual({
      title: "Family Chat", type: "note-complete", body: "一份共享清单已完成",
      url: "/notes?item=checklist", familyId: "home", tag: "note-checklist",
    });
    expect(options).toEqual({ TTL: 3600, urgency: "high" });
    expect((await run()).body.notes.claimed).toBe(0);
    expect(state.sendNotification).toHaveBeenCalledOnce();
    expect(state.logs).toHaveLength(0);
  });

  it("leaves retry mode exclusively for failed message deliveries", async () => {
    const { state, claim, run } = setup();
    const { status, body } = await run("retry");
    expect(status).toBe(200);
    expect(body).not.toHaveProperty("notes");
    expect(claim).not.toHaveBeenCalled();
    expect(state.sendNotification).not.toHaveBeenCalled();
  });

  it("keeps message delivery running when the notes RPC fails", async () => {
    const { state, claim, run } = setup();
    claim.mockReset().mockReturnValue({ error: { message: "internal detail" } });
    state.recipient.created_at = state.message.created_at = new Date(Date.now() - 61_000).toISOString();
    state.recipients.push(state.recipient);
    expect(await run()).toEqual({ status: 503, body: {
      ok: false, scanned: 1, sent: 1, gone: 0, failed: 0, skipped: 0,
      notes: { ok: false, error: "note_delivery_unavailable" },
    } });
    expect(state.logs).toMatchObject([{ message_id: "msg", status: "sent" }]);
  });

  it("still delivers notes and attributes the failure when the message query throws", async () => {
    const { state, completion, run } = setup();
    const from = state.db.from;
    vi.spyOn(state.db, "from").mockImplementation(table => {
      if (table === "message_recipients") throw new Error("internal detail");
      return from(table);
    });
    expect(await run()).toEqual({ status: 500, body: { ok: false, error: "push_flush_failed", notes: delivered } });
    expect(completion.pushed_at).toEqual(expect.any(String));
  });

  it("respects foreground presence outside chat, disabled devices, family scope and the provider allowlist", async () => {
    const { state, completion, run } = setup();
    Object.assign(state.presence, { is_active: true, current_page: "notes" });
    expect((await run()).body.notes).toEqual(skipped);
    expect(completion.pushed_at).toEqual(expect.any(String));
    expect(state.sendNotification).not.toHaveBeenCalled();

    const other = setup();
    const [phone] = other.state.subscriptions;
    other.state.subscriptions.splice(0, 1,
      { ...phone, messages_enabled: false }, { ...phone, enabled: false },
      { ...phone, family_id: "other" }, { ...phone, member_id: "other" },
      { ...phone, endpoint: "https://example.invalid/push" },
    );
    expect((await other.run()).body.notes).toEqual(skipped);
    expect(other.state.sendNotification).not.toHaveBeenCalled();
  });

  it.each([{ active: false }, { read_at: "read" }, { claimed_at: "replaced" }, { pushed_at: "processed" }])(
    "cancels a stale claim before delivery when the completion changed %j", async change => {
      const { state, completion, run } = setup();
      Object.assign(completion, change);
      const original = { ...completion };
      expect((await run()).body.notes).toEqual(skipped);
      expect(state.sendNotification).not.toHaveBeenCalled();
      expect(completion).toEqual(original);
    },
  );

  it.each([404, 410])("disables a gone subscription on %i and finishes the lease", async statusCode => {
    const { state, completion, run } = setup();
    state.sendNotification.mockRejectedValue({ statusCode });
    expect((await run()).body.notes).toEqual(skipped);
    expect(state.subscriptions[0]).toMatchObject({ enabled: false, disabled_reason: "gone" });
    expect(completion.pushed_at).toEqual(expect.any(String));
  });

  it("leaves a transient failure unacknowledged until the database issues a new lease", async () => {
    const { state, completion, claim, run } = setup();
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 });
    const failure = await run();
    expect(failure.status).toBe(503);
    expect(failure.body).toMatchObject({ ok: false, notes: { ...delivered, ok: false, sent: 0, retry: 1 } });
    expect(completion.pushed_at).toBeNull();
    expect((await run()).body.notes.claimed).toBe(0);
    completion.claimed_at = "2026-12-27T10:02:00Z";
    claim.mockReturnValueOnce({ data: [{ ...lease, claimed_at: completion.claimed_at }], error: null });
    expect((await run()).body.notes).toEqual(delivered);
    expect(state.sendNotification).toHaveBeenCalledTimes(2);
    expect(completion.pushed_at).toEqual(expect.any(String));
  });

  it("counts the recipient once if one device accepts and another fails", async () => {
    const { state, completion, run } = setup();
    state.subscriptions.push({ ...state.subscriptions[0], id: "second", endpoint: "https://web.push.apple.com/second" });
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 });
    expect((await run()).body.notes).toEqual(delivered);
    expect(state.sendNotification).toHaveBeenCalledTimes(2);
    expect(completion.pushed_at).toEqual(expect.any(String));
  });
});
