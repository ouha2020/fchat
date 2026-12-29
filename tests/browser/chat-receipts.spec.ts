import type { Page } from "@playwright/test";
import { summarizePushEndpoint } from "../../lib/pushEndpointServer";
import { expect, otherMemberId, session, test } from "./fixtures";

// Model the Page Visibility events around screen lock. No real Push or device.
async function visibility(page: Page, visible: boolean) {
  await page.evaluate(value => {
    Object.defineProperties(document, {
      visibilityState: { configurable: true, value: value ? "visible" : "hidden" },
      hidden: { configurable: true, value: !value },
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
}

function observeReceipts(page: Page) {
  const delivered: string[] = [];
  const read: string[] = [];
  page.on("request", request => {
    const rpc = new URL(request.url()).pathname.split("/").at(-1);
    if (rpc !== "mark_messages_delivered" && rpc !== "mark_messages_read") return;
    const target = rpc === "mark_messages_read" ? read : delivered;
    target.push(...request.postDataJSON().p_message_ids);
  });
  return { delivered, read };
}

test("chat leaves notification audio to the system and still counts background messages", async ({ page, app }) => {
  const endpoint = "https://push.example.test/chat";
  await page.addInitScript(endpoint => {
    Object.defineProperty(window, "Notification", { value: { permission: "granted" } });
    const pushManager = { getSubscription: async () => ({ endpoint, expirationTime: null }) };
    Object.defineProperty(navigator.serviceWorker, "getRegistration", { value: async () => ({ pushManager }) });

    // Catch both first-gesture audio unlock and playback on incoming messages.
    window.AudioContext = class extends AudioContext {
      constructor() {
        super();
        performance.mark("chat-audio");
      }
    };
    HTMLMediaElement.prototype.play = async () => { performance.mark("chat-audio"); };
  }, endpoint);
  const subscription = { ...summarizePushEndpoint(endpoint), enabled: true, messages_enabled: true };
  const diagnostics = app.hold("/api/push/diagnostics", { data: { ok: true, subscriptions: [subscription] } });
  diagnostics.release();
  app.makeMessages(1);
  await page.goto("/chat");
  await diagnostics.finished;
  await page.getByRole("textbox").click();
  await expect.poll(() => app.channels.some(channel => channel.topic.includes("message_events:"))).toBe(true);
  const title = await page.title();
  expect(title).toBe("Family Chat");
  app.makeMessages(2);
  app.messageEvent(app.messages[1].id);
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  await expect(page).toHaveTitle(title);

  await visibility(page, false);
  app.makeMessages(3);
  app.messages[2].sender_member_id = otherMemberId;
  app.messageEvent(app.messages[2].id);
  await expect(page).toHaveTitle("(1) " + title);
  await visibility(page, true);
  await expect(page).toHaveTitle(title);
  expect(await page.evaluate(() => performance.getEntriesByName("chat-audio").length)).toBe(0);
});

test("hidden chat keeps family and private messages eligible for push until visible", async ({ page, app }) => {
  const reports = observeReceipts(page);
  await page.clock.install();
  app.makeMessages(1);
  await page.goto("/chat?whisper=" + otherMemberId);
  const field = page.getByRole("textbox");
  await field.fill("合成私聊草稿");
  await expect.poll(() => app.channels.some(channel => channel.filters.some(
    entry => entry.table === "message_realtime_events"))).toBe(true);
  await visibility(page, false);
  // The background socket can remain connected after presence expires.
  await page.clock.fastForward(65_000);
  app.makeMessages(3);
  const incoming = app.messages.slice(1);
  incoming[1].sender_member_id = otherMemberId;
  incoming[1].recipient_member_id = session.member_id;
  for (const message of incoming) app.messageEvent(message.id);
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await page.clock.runFor(1400);
  expect(reports).toEqual({ delivered: [], read: [] });
  await visibility(page, true);
  await visibility(page, true);
  const ids = incoming.map(message => message.id).sort();
  await expect.poll(() => reports.read.slice().sort()).toEqual(ids);
  await page.clock.runFor(1400);
  expect(reports.delivered.slice().sort()).toEqual(ids);
  expect(reports.read.slice().sort()).toEqual(ids);
  await expect(field).toHaveValue("合成私聊草稿");
  await expect(field).toHaveAccessibleName(/悄悄话/);
  expect(app.count("send_message")).toBe(0);
});

test("locking before the receipt timers fire pauses both batches until return", async ({ page, app }) => {
  const reports = observeReceipts(page);
  await page.clock.install({ time: new Date("2026-10-05T06:00:00Z") });
  app.makeMessages(1);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(1);
  await expect.poll(() => app.channels.some(channel => channel.filters.some(
    entry => entry.table === "message_realtime_events"))).toBe(true);
  await page.clock.pauseAt(new Date("2026-10-05T06:01:00Z"));
  app.makeMessages(2);
  const id = app.messages[1].id;
  app.messageEvent(id);
  await expect.poll(async () => {
    await page.clock.runFor(180);
    return app.count("get_messages_by_ids_for_member");
  }).toBeGreaterThan(0);
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  await visibility(page, false);
  await page.clock.runFor(1500);
  expect(reports).toEqual({ delivered: [], read: [] });
  await visibility(page, true);
  await page.clock.runFor(1500);
  await expect.poll(() => reports.read).toEqual([id]);
  expect(reports.delivered).toEqual([id]);
});
