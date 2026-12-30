import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as flush from "@/app/api/schedule/flush-reminders/route";
import * as retry from "@/app/api/schedule/retry-reminders/route";
import { POST as retryPush } from "@/app/api/push/retry-failed/route";
import { fixture, edgeHandler } from "./helpers/pushDelivery";

const job = vi.hoisted(() => vi.fn());
vi.mock("@/lib/scheduleReminderServer", () => ({ flushDueScheduleReminders: job, retryFailedScheduleReminders: job }));
vi.mock("@/lib/pushMessageServer", () => ({ retryFailedPushNotifications: job }));
beforeEach(() => {
  vi.stubEnv("PUSH_FLUSH_SECRET", "push");
  vi.stubEnv("SCHEDULE_REMINDER_SECRET", "calendar");
  vi.stubEnv("CRON_SECRET", "");
  job.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("scheduler authentication", () => {
  it("fails closed without credentials and limits the legacy fallback to schedules", async () => {
    vi.stubEnv("PUSH_FLUSH_SECRET", undefined);
    vi.stubEnv("SCHEDULE_REMINDER_SECRET", undefined);
    const request = new Request("https://fixture.invalid/run", {
      method: "POST", headers: { authorization: "Bearer legacy" },
    });
    expect((await flush.POST(request)).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "legacy");
    expect((await retryPush(request)).status).toBe(503);
    expect(job).not.toHaveBeenCalled();
    expect((await flush.POST(request)).status).toBe(200);
    expect(job).toHaveBeenCalledOnce();
  });

  it.each([flush, retry])("has no read-only method for schedule writes %$", route => {
    expect("GET" in route).toBe(false);
  });
  it.each([[flush.POST,"calendar"], [retry.POST,"calendar"], [retryPush,"push"]] as const)(
    "checks the intended credential and origin before the job %$", async (handler, token) => {
      const send = (secret: string, origin = "https://fixture.invalid") => handler(new Request("https://fixture.invalid/run",
        { method: "POST", headers: { origin, authorization: "Bearer " + secret } }));
      expect((await send("wrong")).status).toBe(401);
      expect((await send(token + "1")).status).toBe(401);
      expect((await send(token, "https://other.invalid")).status).toBe(403);
      expect(job).not.toHaveBeenCalled();
      expect((await send(token)).status).toBe(200);
      expect(job).toHaveBeenCalledOnce();
    });
  it.each(["message-push", "schedule-reminders"] as const)("accepts POST only in the %s worker", async name => {
    const state = fixture();
    const key = name === "message-push" ? "PUSH_FLUSH_SECRET" : "SCHEDULE_REMINDER_SECRET";
    const run = edgeHandler(name, state, { [key]: "fixture" });
    const req = (method: string, token: string) => new Request("https://fixture.invalid/" + name, {
      method, headers: { authorization: "Bearer " + token },
    });
    expect((await run(req("GET", "fixture"))).status).toBe(405);
    expect((await run(req("POST", "mistake"))).status).toBe(401);
    expect(state.sendNotification).not.toHaveBeenCalled();
    expect((await run(req("POST", "fixture"))).status).toBe(200);
  });
});
