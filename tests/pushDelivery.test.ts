import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { flushPendingPushNotifications, retryFailedPushNotifications, sendImmediateMessageNotification } from "@/lib/pushMessageServer";
import { flushDueScheduleReminders } from "@/lib/scheduleReminderServer";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { getWebPush, WEB_PUSH_DELIVERY_OPTIONS } from "@/lib/webPushServer";
import { edgeWorker, fixture } from "./helpers/pushDelivery";

vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: vi.fn() }));
vi.mock("@/lib/webPushServer", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/webPushServer")>(), getWebPush: vi.fn(),
}));

const immediate = () => sendImmediateMessageNotification(
  { family_id: "home", member_id: "parent", nickname: "parent" }, "msg",
);
const advance = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

describe.each(["Next", "Edge"])("%s notification delivery", runtime => {
  let state: ReturnType<typeof fixture>;
  let flush: () => Promise<unknown>;
  let retry: () => Promise<unknown>;
  let reminders: () => Promise<unknown>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T10:00:00Z"));
    state = fixture();
    vi.mocked(getSupabaseAdmin).mockReturnValue(state.db as unknown as ReturnType<typeof getSupabaseAdmin>);
    vi.mocked(getWebPush).mockReturnValue(state as unknown as ReturnType<typeof getWebPush>);
    if (runtime === "Edge") {
      const messages = edgeWorker("message-push", state);
      const schedule = edgeWorker("schedule-reminders", state);
      flush = () => messages("flush");
      retry = () => messages("retry");
      reminders = () => schedule("flush");
    } else {
      flush = flushPendingPushNotifications;
      retry = retryFailedPushNotifications;
      reminders = flushDueScheduleReminders;
    }
  });
  afterEach(() => vi.useRealTimers());

  it.each([true, false])("recovers after a lost pagehide heartbeat (immediate request %s)", async sent => {
    state.presence.is_active = true;
    if (sent) await immediate();
    advance(31);
    await flush();
    expect(state.sendNotification).not.toHaveBeenCalled();
    expect(state.recipient.notified_at).toBeNull();
    advance(60);
    await flush();
    await flush();
    await immediate();
    expect(state.sendNotification).toHaveBeenCalledOnce();
    expect(state.logs.filter(log => log.status === "sent")).toHaveLength(1);
    expect(state.recipient.notified_at).toBeTruthy();
  });

  it("keeps a renewed foreground session silent and drains the queue", async () => {
    state.presence.is_active = true;
    await immediate();
    advance(80);
    state.presence.last_seen_at = new Date().toISOString();
    await flush();
    expect(state.recipient.notified_at).toBeTruthy();
    advance(90);
    await flush();
    expect(state.sendNotification).not.toHaveBeenCalled();
  });

  it.each(["read", "delivered", "removed", "withdrawn", "disabled", "sender"])(
    "rechecks eligibility before recovering a pending message (%s)", async reason => {
      state.presence.is_active = true;
      await immediate();
      advance(90);
      if (reason === "read" || reason === "delivered") state.recipient.delivery_state = reason;
      if (reason === "removed") state.members[1].status = "left";
      if (reason === "withdrawn") state.message.deleted_at = new Date().toISOString();
      if (reason === "disabled") state.subscriptions[0].messages_enabled = false;
      if (reason === "sender") state.message.sender_member_id = "child";
      await flush();
      expect(state.sendNotification).not.toHaveBeenCalled();
    },
  );

  it("respects backoff and lets retry handle a transient failure just once", async () => {
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 });
    await immediate();
    advance(61);
    await flush();
    expect(state.sendNotification).toHaveBeenCalledOnce();
    advance(65);
    await retry();
    await flush();
    expect(state.sendNotification).toHaveBeenCalledTimes(2);
    expect(state.logs).toMatchObject([{ status: "sent", retry_count: 1 }]);
  });

  it("cannot resend an acknowledged request after a lost HTTP response", async () => {
    await immediate();
    await expect(immediate()).resolves.toMatchObject({ skippedReason: "already_requested" });
    advance(65);
    await flush();
    expect(state.sendNotification).toHaveBeenCalledOnce();
  });

  it("stops at the retry cap even when flush keeps running", async () => {
    state.sendNotification.mockRejectedValue({ statusCode: 503 });
    await immediate();
    for (const seconds of [121, 601, 1801, 1801]) {
      advance(seconds);
      await flush();
      await retry();
    }
    expect(state.sendNotification).toHaveBeenCalledTimes(4);
    expect(state.logs).toMatchObject([{ status: "failed", retry_count: 3, next_retry_at: null }]);
  });

  it.each([404, 410])("stops expired devices on HTTP %s without affecting other devices", async statusCode => {
    state.subscriptions.push({ ...state.subscriptions[0], id: "other", endpoint: "https://push.example.test/other" });
    state.sendNotification.mockRejectedValueOnce({ statusCode });
    advance(61);
    await flush();
    advance(300);
    await retry();
    expect(state.subscriptions.map(sub => sub.enabled)).toEqual([false, true]);
    expect(state.sendNotification).toHaveBeenCalledTimes(2);
    expect(state.logs).toMatchObject([{ status: "sent" }, { status: "gone" }]);
  });

  it("does not burn the retry when the last heartbeat preceded the retry window", async () => {
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 });
    await immediate();
    advance(115);
    state.presence.is_active = true;
    state.presence.last_seen_at = new Date().toISOString();
    advance(6);
    await retry();
    expect(state.logs[0]).toMatchObject({ status: "failed", retry_count: 0 });
    expect(Date.parse(String(state.logs[0].next_retry_at))).toBeGreaterThan(Date.now());
    advance(300);
    await retry();
    expect(state.sendNotification).toHaveBeenCalledTimes(2);
  });

  it("does not let 100 deleted subscriptions block a valid retry", async () => {
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 });
    await immediate();
    state.logs.unshift(...Array.from({ length: 100 }, (_, index) => ({
      ...state.logs[0], id: "gone-" + index, next_retry_at: new Date().toISOString(), subscription_id: null,
    })));
    advance(125);
    await retry();
    expect(state.sendNotification).toHaveBeenCalledTimes(2);
  });

  it("retries only the failed device, excluding expired and successful subscriptions", async () => {
    for (const id of ["tablet", "old"]) state.subscriptions.push({
      ...state.subscriptions[0], id, endpoint: "https://push.example.test/" + id,
    });
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 })
      .mockResolvedValueOnce({}).mockRejectedValueOnce({ statusCode: 410 });
    await immediate();
    expect(state.subscriptions[2].enabled).toBe(false);
    advance(130);
    await retry();
    expect(state.sendNotification).toHaveBeenCalledTimes(4);
    expect(state.sendNotification.mock.calls[3][0].endpoint).toBe(state.subscriptions[0].endpoint);
  });

  it("rejects a subscription whose member changed before the retry", async () => {
    state.sendNotification.mockRejectedValueOnce({ statusCode: 503 });
    await immediate();
    state.subscriptions[0].member_id = "parent";
    advance(125);
    await retry();
    expect(state.sendNotification).toHaveBeenCalledOnce();
  });

  it("rechecks a pre-reminder heartbeat on the next due tick without using a provider attempt", async () => {
    state.presence.is_active = true;
    state.presence.current_page = "schedule";
    await reminders();
    expect(state.sendNotification).not.toHaveBeenCalled();
    expect(state.reminder).toMatchObject({ status: "pending", attempt_count: 0 });
    advance(61);
    await reminders();
    expect(state.reminder).toMatchObject({ status: "sent", attempt_count: 1 });
    expect(state.sendNotification).toHaveBeenCalledOnce();
  });

  it("preserves in-app reminders for active members", async () => {
    advance(5);
    state.presence.is_active = true;
    state.presence.last_seen_at = new Date().toISOString();
    await reminders();
    expect(state.reminder).toMatchObject({ status: "skipped", skipped_reason: "active_recently" });
    expect(state.sendNotification).not.toHaveBeenCalled();
  });

  it.each(["private", "cancelled", "expired"])("rechecks %s reminders after a lost heartbeat", async reason => {
    state.presence.is_active = true;
    await reminders();
    advance(reason === "expired" ? 301 : 61);
    if (reason === "private") {
      state.item.creator_member_id = "parent";
      state.item.assignee_member_id = "parent";
    }
    if (reason === "cancelled") state.item.status = "cancelled";
    await reminders();
    expect(state.reminder.status).toBe("skipped");
    expect(state.sendNotification).not.toHaveBeenCalled();
  });

  it("delivers due reminders with the same urgency on both runtimes", async () => {
    await reminders();
    expect(state.sendNotification).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), WEB_PUSH_DELIVERY_OPTIONS,
    );
  });
});
