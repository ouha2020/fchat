import type { Page } from "@playwright/test";
import { test, expect, itemA, itemB, otherMemberId, session } from "./fixtures";

interface MicrophoneControl {
  allow: (index: number) => void;
  deny: (index: number) => void;
  stats: () => { requests: number; tracks: number; ended: number; started: number; elapsed: number };
}
const microphone = (page: Page) => page.evaluate(() =>
  (window as unknown as { __microphone: MicrophoneControl }).__microphone.stats());
const grant = (page: Page, index = 0) => page.evaluate((index) =>
  (window as unknown as { __microphone: MicrophoneControl }).__microphone.allow(index), index);
const scheduleUrl = `/schedule?view=day&date=2026-10-05&item=${itemA}`;
const flush = (page: Page) => page.evaluate(() => new Promise<void>((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function installMicrophone(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("family-chat:voice-recording-consent:v1", "yes");
    const requests: Array<{ resolve: (stream: MediaStream) => void; reject: (error: Error) => void }> = [];
    const tracks: MediaStreamTrack[] = [];
    let started = 0; let startedAt = 0;
    const NativeRecorder = window.MediaRecorder;
    window.MediaRecorder = class extends NativeRecorder {
      start(timeslice?: number) { started += 1; startedAt = Date.now(); super.start(timeslice); }
    };
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve, reject) => requests.push({ resolve, reject }));
    Object.defineProperty(window, "__microphone", { value: {
      allow(index: number) {
        // Synthetic browser-generated audio: the hardware microphone is never accessed.
        const context = new AudioContext();
        const destination = context.createMediaStreamDestination();
        const oscillator = context.createOscillator(); oscillator.connect(destination); oscillator.start();
        for (const track of destination.stream.getTracks()) {
          const stop = track.stop.bind(track);
          track.stop = () => { stop(); void context.close().catch(() => undefined); };
          tracks.push(track);
        }
        requests[index].resolve(destination.stream);
      },
      deny(index: number) { requests[index].reject(new DOMException("Permission denied", "NotAllowedError")); },
      stats: () => ({ requests: requests.length, tracks: tracks.length,
        ended: tracks.filter((track) => track.readyState === "ended").length,
        started, elapsed: startedAt ? Date.now() - startedAt : 0 }),
    } });
  });
}
async function holdVoice(page: Page, requestCount = 1) {
  const button = page.getByRole("button", { name: "录制语音", exact: true });
  await expect(button).toBeEnabled();
  const box = await button.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await expect.poll(async () => (await microphone(page)).requests).toBe(requestCount);
}

test("Xiaoya greets but cannot change the recipient while microphone permission is pending", async ({ page, app }) => {
  await page.clock.install();
  await installMicrophone(page);
  await page.goto("/chat");
  await page.getByRole("button", { name: "录制语音", exact: true }).press("Enter");
  await expect.poll(async () => (await microphone(page)).requests).toBe(1);
  const open = page.getByRole("button", { name: "和小芽说话" });
  await expect(open.locator('[data-enter="true"]')).toBeVisible();
  await page.clock.fastForward(9200);
  await expect(open.locator("[data-motion]")).toHaveCount(0);
  await open.click();
  await expect(page.getByText("我在呀")).toBeVisible();
  await expect(page.getByText("请先完成当前操作")).toBeVisible();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toHaveCount(0);
  await expect(page).not.toHaveURL(/keeper/);
  await page.evaluate(() => (window as unknown as { __microphone: MicrophoneControl }).__microphone.deny(0));
  await expect(page.getByText("无法使用麦克风，请在浏览器设置中允许麦克风权限。", { exact: true })).toBeVisible();
  await open.click();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  await expect(page).not.toHaveURL(/keeper/);
  expect((await microphone(page)).started).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

test("denied microphone permission leaves chat usable and can be retried", async ({ page, app }) => {
  await installMicrophone(page); await page.goto("/chat");
  await holdVoice(page);
  await page.evaluate(() => (window as unknown as { __microphone: MicrophoneControl }).__microphone.deny(0));
  await page.mouse.up();
  await expect(page.getByText("无法使用麦克风，请在浏览器设置中允许麦克风权限。", { exact: true })).toBeVisible();
  await holdVoice(page, 2);
  await page.mouse.up(); await grant(page, 1); await flush(page);
  expect((await microphone(page)).started).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

test("a cancelled permission response cannot restart chat recording or cancel its replacement", async ({ page, app }) => {
  await installMicrophone(page); await page.goto("/chat");
  await holdVoice(page);
  await page.evaluate(() => document.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 })));
  await page.mouse.up();
  await holdVoice(page, 2);
  await grant(page, 0); await flush(page);
  expect(await microphone(page)).toMatchObject({ tracks: 1, ended: 1, started: 0 });
  await grant(page, 1);
  await expect.poll(async () => (await microphone(page)).started).toBe(1);
  await page.mouse.move(1, 1); await page.mouse.up();
  await expect.poll(async () => (await microphone(page)).ended).toBe(2);
  expect(app.count("send_message")).toBe(0); expect(app.count("/api/upload/audio")).toBe(0);
});

test("backgrounding an active chat recording releases tracks without sending", async ({ page, app }) => {
  await page.clock.install();
  await installMicrophone(page); await page.goto("/chat"); await holdVoice(page); await grant(page);
  await expect.poll(async () => (await microphone(page)).started).toBe(1);
  await page.clock.fastForward(9200);
  await expect(page.getByRole("button", { name: "和小芽说话" }).locator("[data-motion]")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  await expect(page.getByRole("button", { name: "录制语音", exact: true })).toBeEnabled();
  expect(app.count("send_message")).toBe(0);
});

test("leaving chat while microphone permission is pending releases the late stream", async ({ page, app }) => {
  await installMicrophone(page); await page.goto("/chat"); await holdVoice(page);
  await page.getByRole("link", { name: /个人页/ }).dispatchEvent("click");
  await expect(page).toHaveURL(/\/me/); await page.mouse.up(); await grant(page); await flush(page);
  expect(await microphone(page)).toMatchObject({ tracks: 1, ended: 1, started: 0 });
  expect(app.count("send_message")).toBe(0);
});

for (const cancel of ["pointer", "leave", "close", "switch"] as const) {
  test(`late schedule microphone permission after ${cancel} is discarded`, async ({ page, app }) => {
    await installMicrophone(page); await page.goto(scheduleUrl);
    const panel = page.locator('[role="dialog"][aria-modal="true"]');
    await expect(panel.getByRole("heading", { level: 2, name: "回归日程 A", exact: true })).toBeVisible();
    await holdVoice(page);
    if (cancel === "pointer") {
      await page.getByRole("button", { name: "录制语音", exact: true }).dispatchEvent("pointercancel", { pointerId: 1 });
    } else if (cancel === "leave") {
      await page.mouse.move(1, 1);
    } else if (cancel === "close") {
      await panel.getByRole("button", { name: "取消", exact: true }).dispatchEvent("click");
    } else {
      await page.evaluate(({ familyId, itemId }) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
        data: { type: "family-chat:schedule-reminder", familyId, scheduleItemId: itemId },
      })), { familyId: session.family_id, itemId: itemB });
      await expect(panel.getByRole("heading", { level: 2, name: "回归日程 B", exact: true })).toBeVisible();
    }
    await page.mouse.up(); await grant(page); await flush(page);
    expect(await microphone(page)).toMatchObject({ tracks: 1, ended: 1, started: 0 });
    expect(app.count("create_schedule_context_event")).toBe(0); expect(app.count("/api/upload/audio")).toBe(0);
    if (cancel === "leave") {
      await holdVoice(page, 2); await page.mouse.up(); await grant(page, 1); await flush(page);
      expect(await microphone(page)).toMatchObject({ tracks: 2, ended: 2, started: 0 });
    }
  });
}

test("schedule viewport changes discard active recording and keep the composer usable", async ({ page, app }) => {
  await installMicrophone(page); await page.goto(scheduleUrl); await holdVoice(page); await grant(page);
  await expect.poll(async () => (await microphone(page)).started).toBe(1);
  await page.setViewportSize({ width: 430, height: 520 }); await flush(page); await page.mouse.up();
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  await expect(page.getByPlaceholder("写一条记录")).toBeEnabled();
  expect(app.count("create_schedule_context_event")).toBe(0);
});

test("closing schedule during an audio upload aborts XHR without creating a record", async ({ page, app }) => {
  await installMicrophone(page);
  await page.addInitScript(() => {
    let aborts = 0;
    const nativeAbort = XMLHttpRequest.prototype.abort;
    XMLHttpRequest.prototype.abort = function () { aborts += 1; return nativeAbort.call(this); };
    Object.defineProperty(window, "__audioUploadAborts", { value: () => aborts });
  });
  await page.goto(scheduleUrl); await holdVoice(page); await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  const held = app.hold("/api/upload/audio");
  await page.mouse.up(); await held.arrived;
  await page.locator('[role="dialog"][aria-modal="true"]').getByRole("button", { name: "取消", exact: true }).click();
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __audioUploadAborts: () => number }).__audioUploadAborts())).toBeGreaterThan(0);
  held.release(); await held.finished; await flush(page);
  expect(app.count("create_schedule_context_event")).toBe(0);
});

test("normal native chat recording uploads once and saves a playable audio message", async ({ page, app }) => {
  app.makeMessages(200);
  await installMicrophone(page); await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(100);
  await page.locator("[data-chat-scroll]").evaluate((element) => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await expect(page.locator("[data-message-id]")).toHaveCount(200);
  await holdVoice(page); await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  const bar = await page.locator(".native-input-bar").boundingBox();
  await page.mouse.move(bar!.x + bar!.width / 2, bar!.y + bar!.height / 2); await page.mouse.up();
  await expect.poll(() => app.count("send_message")).toBe(1);
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  expect(app.count("/api/upload/audio")).toBe(1);
  await expect(page.locator("[data-message-id]")).toHaveCount(201);
  const audio = page.getByRole("button", { name: /^播放语音消息/ });
  await expect(audio).toBeEnabled(); await audio.click();
  await expect(page.getByRole("button", { name: /^暂停语音消息/ })).toHaveAttribute("aria-pressed", "true");
});

test("normal native schedule recording uploads once and creates one audio record", async ({ page, app }) => {
  await installMicrophone(page); await page.goto(scheduleUrl); await holdVoice(page); await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  await page.mouse.up();
  await expect.poll(() => app.count("create_schedule_context_event")).toBe(1);
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  expect(app.count("/api/upload/audio")).toBe(1);
  await expect(page.getByRole("button", { name: "录制语音", exact: true })).toBeEnabled();
});

test("a schedule audio record committed before closing still requests its collaboration notification", async ({ page, app }) => {
  await installMicrophone(page); await page.goto(scheduleUrl); await holdVoice(page); await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  const saved = app.hold("create_schedule_context_event");
  await page.mouse.up(); await saved.arrived;
  const panel = page.locator('[role="dialog"][aria-modal="true"]');
  await panel.getByRole("button", { name: "取消", exact: true }).click();
  await expect(panel).toHaveCount(0);
  saved.release(); await saved.finished; await flush(page);
  await expect.poll(() => app.count("/api/schedule/collaboration-notify")).toBe(1);
  expect(app.count("create_schedule_context_event")).toBe(1);
  expect(app.count("/api/upload/audio")).toBe(1);
  await expect(panel).toHaveCount(0);
});

test("cold notification entry and successive message targets each recover the intended anchor", async ({ page, app }) => {
  app.makeMessages(1200);
  const firstId = app.messages[0].id; const secondId = app.messages[60].id;
  await page.goto(`/chat?mid=${firstId}`);
  await expect(page.locator(`[data-message-id="${firstId}"]`)).toBeInViewport();
  await expect(page.locator("[data-message-id]")).toHaveCount(101);
  await page.evaluate(({ familyId, messageId }) => {
    history.replaceState(null, "", `/chat?mid=${messageId}`);
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:push-received", familyId, messageId },
    }));
  }, { familyId: session.family_id, messageId: secondId });
  await expect(page.locator(`[data-message-id="${secondId}"]`)).toBeInViewport();
  await expect(page.locator("[data-message-id]")).toHaveCount(102);
  // Wait across the existing 180/520ms bottom-follow window to verify a stable destination.
  await page.waitForTimeout(650);
  await expect(page.locator(`[data-message-id="${secondId}"]`)).toBeInViewport();
  await page.evaluate(({ familyId, itemId }) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:push-received", familyId, messageId: itemId },
    }));
  }, { familyId: "another-family", itemId: app.messages[6].id });
  await flush(page);
  await expect(page.locator(`[data-message-id="${app.messages[6].id}"]`)).toHaveCount(0);
});

test("returning to latest retires a notification target across reloads and preserves other URL state", async ({ page, app }) => {
  app.makeMessages(160);
  const mid = app.messages[12].id;
  const last = page.locator(`[data-message-id="${app.messages[159].id}"]`);
  await page.goto(`/chat?mid=${mid}&from=home#thread`);
  await expect(page.locator(`[data-message-id="${mid}"]`)).toBeInViewport();
  await page.locator(".chat-dock").getByRole("button", { name: "回到最新消息" }).click();
  await expect(last).toBeInViewport();
  await expect(page).toHaveURL(/\/chat\?from=home#thread$/);
  const before = app.count("get_message_for_member");
  await page.reload();
  await expect(last).toBeInViewport();
  await flush(page);
  expect(app.count("get_message_for_member")).toBe(before);
});

test("cold chat reveals the notification row without first showing the latest messages", async ({ page, app }) => {
  app.makeMessages(160);
  const mid = app.messages[12].id;
  const delayed = app.hold("get_message_for_member");
  const log = page.getByRole("log");
  try {
    await page.goto(`/chat?mid=${mid}`);
    await delayed.arrived;
    await expect(log.locator("[data-message-id]")).toHaveCount(100);
    await expect(log).toHaveAttribute("aria-busy", "true");
    await expect(log.locator("[data-message-id]").last()).toBeHidden();
    await expect(page.locator(".app-loading-screen")).toHaveCount(0);
  } finally {
    delayed.release();
  }
  const target = log.locator(`[data-message-id="${mid}"]`);
  await expect(target).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(log).not.toHaveAttribute("aria-busy", "true");
});

test("an unavailable notification target still reveals the current conversation", async ({ page, app }) => {
  app.makeMessages(6);
  await page.goto("/chat?mid=40000000-0000-4000-8000-000000000099");
  await expect(page.getByText("回归消息 6", { exact: true })).toBeVisible();
  await expect(page.getByRole("log")).not.toHaveAttribute("aria-busy", "true");
});

test("a slow notification lookup cannot undo an explicit jump to latest", async ({ page, app }) => {
  app.makeMessages(160);
  const mid = app.messages[12].id;
  const last = page.locator(`[data-message-id="${app.messages[159].id}"]`);
  const delayed = app.hold("get_message_for_member");
  try {
    await page.goto(`/chat?mid=${mid}`);
    await delayed.arrived;
    await expect(last).toHaveCount(1);
    const status = page.locator(".chat-refresh-status");
    await expect(status).toContainText("正在定位通知中的消息");
    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 640 });
      const jump = status.getByRole("button", { name: "回到最新消息" });
      await expect(jump).toBeInViewport({ ratio: 1 });
      expect(await jump.evaluate(button => document.documentElement.scrollWidth <= innerWidth &&
        button.scrollWidth <= button.clientWidth && button.clientHeight >= 44)).toBe(true);
    }
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect(app.count("get_message_for_member")).toBe(1);
    await status.getByRole("button", { name: "回到最新消息" }).click();
    await expect(status).not.toContainText("正在定位通知中的消息");
    await expect(last).toBeVisible();
  } finally {
    delayed.release();
  }
  await expect(page.locator(`[data-message-id="${mid}"]`)).toHaveCount(1);
  await flush(page);
  await expect(last).toBeInViewport();
  await expect(page).toHaveURL(/\/chat$/);
});

test("a notification click with a stale URL opens its target and an older response cannot steal it", async ({ page, app }) => {
  app.makeMessages(200);
  const firstId = app.messages[0].id; const secondId = app.messages[60].id;
  await page.goto("/chat"); await expect(page.locator("[data-message-id]")).toHaveCount(100);
  const first = app.hold("get_message_for_member", undefined, (body) => body.p_message_id === firstId);
  const open = (messageId: string) => page.evaluate(({ familyId, messageId }) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:push-received", familyId, messageId, openedFromNotification: true },
    }));
  }, { familyId: session.family_id, messageId });
  await open(firstId); await first.arrived;
  await open(secondId);
  await expect(page).toHaveURL(new RegExp(`mid=${secondId}`));
  await expect(page.locator(`[data-message-id="${secondId}"]`)).toBeInViewport({ ratio: 1 });
  first.release(); await first.finished; await flush(page);
  await page.waitForTimeout(650);
  await expect(page).toHaveURL(new RegExp(`mid=${secondId}`));
  await expect(page.locator(`[data-message-id="${secondId}"]`)).toBeInViewport({ ratio: 1 });
});

test("successive schedule reminder signals open each item and ignore another family", async ({ page, app }) => {
  await page.goto(scheduleUrl);
  const panel = page.locator('[role="dialog"][aria-modal="true"]');
  await expect(panel.getByRole("heading", { level: 2, name: "回归日程 A", exact: true })).toBeVisible();
  await expect.poll(() => app.channels.some((channel) => channel.topic.includes("schedule-events:"))).toBe(true);
  for (const [itemId, name] of [[itemB, "回归日程 B"], [itemA, "回归日程 A"]]) {
    await page.evaluate(({ familyId, itemId }) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:schedule-reminder", familyId, scheduleItemId: itemId },
    })), { familyId: session.family_id, itemId });
    await expect(panel.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  }
  await page.evaluate((itemId) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
    data: { type: "family-chat:schedule-reminder", familyId: "another-family", scheduleItemId: itemId },
  })), itemB);
  await flush(page);
  await expect(panel.getByRole("heading", { level: 2, name: "回归日程 A", exact: true })).toBeVisible();
});

test("a chat whisper records and uploads once for the chosen listener only", async ({ page, app }) => {
  await installMicrophone(page);
  await page.goto(`/chat?whisper=${otherMemberId}`);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  await holdVoice(page);
  await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  const bar = await page.locator(".native-input-bar").boundingBox();
  await page.mouse.move(bar!.x + bar!.width / 2, bar!.y + bar!.height / 2);
  await page.mouse.up();
  await expect.poll(() => app.count("send_message")).toBe(1);
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  expect(app.messages.at(-1)).toMatchObject({ message_type: "audio", recipient_member_id: otherMemberId });
  expect(app.count("/api/upload/audio")).toBe(1);
  await page.getByRole("button", { name: /^播放语音消息/ }).click();
  await expect(page.getByRole("button", { name: /^暂停语音消息/ })).toHaveAttribute("aria-pressed", "true");
});

test("a removed listener while microphone permission is pending cannot receive a recording", async ({ page, app }) => {
  await page.clock.install({ time: new Date("2026-10-05T06:00:00Z") });
  await installMicrophone(page);
  await page.goto(`/chat?whisper=${otherMemberId}`);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  await holdVoice(page);
  const refresh = app.hold("list_family_members_for_member", {
    data: [{ ...session, id: session.member_id, status: "active" }],
  });
  refresh.release();
  await page.clock.fastForward(121_000);
  await refresh.finished;
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  await grant(page);
  await page.mouse.up();
  await flush(page);
  expect(await microphone(page)).toMatchObject({ tracks: 1, started: 0, ended: 1 });
  expect(app.count("/api/upload/audio")).toBe(0);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("/api/push/send-message-notification")).toBe(0);
});

test("a schedule whisper keeps its audience throughout recording and upload", async ({ page, app }) => {
  await installMicrophone(page);
  await page.goto(scheduleUrl);
  await page.getByRole("button", { name: "记录选项" }).click();
  await page.getByRole("menuitem", { name: "悄悄话" }).click();
  await page.getByRole("button", { name: /回归家人/ }).click();
  await holdVoice(page);
  await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  const saved = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/create_schedule_context_event"));
  await page.mouse.up();
  expect((await saved).postDataJSON()).toMatchObject({
    p_visibility: "private", p_recipient_member_id: otherMemberId,
  });
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  await expect.poll(() => app.count("/api/schedule/collaboration-notify")).toBe(1);
  expect(app.count("/api/upload/audio")).toBe(1);
  expect(app.count("create_schedule_context_event")).toBe(1);
});

test("notification navigation during a whisper never publishes its draft to the family", async ({ page, app }) => {
  app.makeMessages(200);
  const target = app.messages[20].id;
  await page.goto(`/chat?whisper=${otherMemberId}`);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  const input = page.getByRole("textbox");
  await input.fill("尚未提交的私聊");
  const open = (familyId: string) => page.evaluate(({ familyId, messageId }) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:push-received", familyId, messageId, openedFromNotification: true },
    }));
  }, { familyId, messageId: target });
  await open("another-family");
  await flush(page);
  await expect(page).not.toHaveURL(/mid=/);
  await open(session.family_id);
  await expect(page.locator(`[data-message-id="${target}"]`)).toBeInViewport();
  await expect(input).toHaveValue("尚未提交的私聊");
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  expect(app.count("send_message")).toBe(0);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)?.recipient_member_id).toBe(otherMemberId);
});

test("a delayed history page cannot push a newly highlighted message out of view", async ({ page, app }) => {
  app.makeMessages(200);
  const target = app.messages[60].id;
  const late = app.messages[0].id;
  const history = app.hold("list_messages_before");
  const first = app.hold("get_message_for_member", undefined, body => body.p_message_id === late);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(100);
  const open = (messageId: string) => page.evaluate(({ familyId, messageId }) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:push-received", familyId, messageId, openedFromNotification: true },
    }));
  }, { familyId: session.family_id, messageId });
  // The browser may not provide native scroll anchoring during a prepend.
  await page.locator("[data-chat-scroll]").evaluate(el => el.style.overflowAnchor = "none");
  await open(late);
  await first.arrived;
  await open(target);
  await history.arrived;
  first.release();
  await expect(page.locator(`[data-message-id="${late}"]`)).toHaveCount(1);
  await flush(page);
  history.release();
  await expect(page.locator("[data-message-id]")).toHaveCount(161);
  await expect(page.locator(`[data-message-id="${target}"]`)).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveURL(new RegExp(`mid=${target}`));

  // Once the reader scrolls, incoming rows must not snap back to the highlight.
  const viewport = page.locator("[data-chat-scroll]");
  await viewport.dispatchEvent("wheel", { deltaY: 480, bubbles: true });
  const lastRead = page.locator(`[data-message-id="${app.messages[149].id}"]`);
  await lastRead.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await flush(page);
  app.makeMessages(201);
  app.messageEvent(app.messages[200].id);
  await expect(page.locator("[data-message-id]")).toHaveCount(162);
  await expect(lastRead).toBeInViewport({ ratio: 1 });
});

test("protected voice messages require confirmation before uploading", async ({ page, app }) => {
  app.activeSession = { ...session, is_admin: false, family_code: "" };
  await installMicrophone(page);
  await page.goto("/chat");
  const mic = page.getByRole("button", { name: "录制语音", exact: true });
  await mic.press("Enter");
  await expect.poll(async () => (await microphone(page)).requests).toBe(1);
  await grant(page);
  const bar = page.locator(".native-input-bar");
  await expect(bar.getByRole("button", { name: "取消" })).toBeFocused();
  await bar.getByRole("button", { name: "发送", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("发送这段语音吗");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(mic).toBeVisible();
  expect(app.count("/api/upload/audio")).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

test("keyboard whisper recording cancels, restores focus and retries failed audio only for the original recipient", async ({ page, app }) => {
  await installMicrophone(page);
  await page.goto("/chat?whisper=" + otherMemberId);
  const mic = page.getByRole("button", { name: "录制语音", exact: true });
  const cancel = page.locator(".native-input-bar").getByRole("button", { name: "取消" });
  for (let index = 0; index < 2; index++) {
    await mic.press("Enter");
    await expect.poll(async () => (await microphone(page)).requests).toBe(index + 1);
    await grant(page, index);
    await expect(cancel).toBeFocused();
    if (!index) {
      await page.keyboard.press("Escape");
      await expect(mic).toBeFocused();
      await expect.poll(async () => (await microphone(page)).ended).toBe(1);
      expect(app.count("/api/upload/audio")).toBe(0);
    }
  }
  const failure = app.hold("/api/upload/audio", { status: 503, data: { error: "unavailable" } });
  failure.release();
  await page.locator(".native-input-bar").getByRole("button", { name: "发送", exact: true }).click();
  const audio = page.getByLabel("试听待重发的语音");
  await expect(audio).toHaveAttribute("src", /^blob:/);
  expect(app.count("send_message")).toBe(0);
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(mic).toBeFocused();
  await expect(audio).toHaveCount(0);
  expect(app.count("/api/upload/audio")).toBe(2);
  expect(app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)).toMatchObject({ message_type: "audio", recipient_member_id: otherMemberId });
  expect((await microphone(page)).ended).toBe(2);
});

test("another pointer cannot finish a schedule recording and sliding off cancels it", async ({ page, app }) => {
  await installMicrophone(page);
  await page.goto(scheduleUrl);
  await holdVoice(page);
  await grant(page);
  await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
  const mic = page.getByRole("button", { name: "录制语音", exact: true });
  await page.getByRole("button", { name: "停止", exact: true }).dispatchEvent("pointerup", { pointerId: 9, isPrimary: false });
  await flush(page);
  expect((await microphone(page)).ended).toBe(0);
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  await expect(mic).toBeEnabled();
  await expect(page.getByText("已取消录音")).toBeVisible();
  expect(app.count("/api/upload/audio")).toBe(0);
  expect(app.count("create_schedule_context_event")).toBe(0);
});

test("first microphone consent after releasing a press never records until a fresh gesture", async ({ page, app }) => {
  await installMicrophone(page);
  await page.goto("/chat?whisper=" + otherMemberId);
  await page.evaluate(() => localStorage.removeItem("family-chat:voice-recording-consent:v1"));
  const mic = page.getByRole("button", { name: "录制语音", exact: true });
  await mic.click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("是否开始录音");
  await confirm.getByRole("button", { name: "确认" }).click();
  await expect(page.getByText(/请再次按住麦克风/)).toBeVisible();
  expect((await microphone(page)).requests).toBe(0);
  await holdVoice(page);
  await grant(page);
  await expect.poll(async () => (await microphone(page)).started).toBe(1);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect.poll(async () => (await microphone(page)).ended).toBe(1);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("/api/upload/audio")).toBe(0);
});

test.describe("mobile touch input", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  for (const privateChat of [true, false]) {
    test(`touch hold, slide cancel and release keep the ${privateChat ? "chat" : "schedule"} whisper audience`, async ({ page, app }) => {
      await installMicrophone(page);
      await page.goto(privateChat ? "/chat?whisper=" + otherMemberId : scheduleUrl);
      if (!privateChat) {
        await page.getByRole("button", { name: "记录选项" }).tap();
        await page.getByRole("menuitem", { name: "悄悄话" }).tap();
        await page.getByRole("button", { name: /回归家人/ }).tap();
      }
      const mic = page.getByRole("button", { name: "录制语音", exact: true });
      const write = privateChat ? "send_message" : "create_schedule_context_event";
      const cdp = await page.context().newCDPSession(page);
      try {
        for (const i of [0, 1]) {
          await expect(mic).toBeEnabled();
          await mic.scrollIntoViewIfNeeded();
          await flush(page);
          const box = await mic.boundingBox();
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart",
            touchPoints: [{ x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: 1 }] });
          await expect.poll(async () => (await microphone(page)).requests).toBe(i + 1);
          await grant(page, i);
          await expect.poll(async () => (await microphone(page)).started).toBe(i + 1);
          await expect.poll(async () => (await microphone(page)).elapsed).toBeGreaterThan(800);
          if (!i) {
            await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 10, y: 10, id: 1 }] });
            await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
            await expect.poll(async () => (await microphone(page)).ended).toBe(1);
            await expect(mic).toBeEnabled();
            expect(app.count("/api/upload/audio")).toBe(0);
            expect(app.count(write)).toBe(0);
          } else {
            const sent = page.waitForRequest(r => r.url().endsWith("/" + write) && r.method() === "POST", { timeout: 8000 });
            await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
            const payload = (await sent).postDataJSON();
            expect(payload.p_recipient_member_id).toBe(otherMemberId);
            if (!privateChat) expect(payload.p_visibility).toBe("private");
            await expect.poll(async () => (await microphone(page)).ended).toBe(2);
            await expect(mic).toBeEnabled();
            expect(app.count("/api/upload/audio")).toBe(1);
            expect(app.count(write)).toBe(1);
          }
        }
      } finally {
        await cdp.detach();
      }
    });
  }
});

test("confirming a protected recording as an ordinary member uploads and sends exactly once", async ({ page, app }) => {
  app.activeSession = { ...session, is_admin: false, family_code: "" };
  await installMicrophone(page);
  await page.goto("/chat");
  await page.getByRole("button", { name: "录制语音", exact: true }).press("Enter");
  await expect.poll(async () => (await microphone(page)).requests).toBe(1);
  await grant(page);
  const bar = page.locator(".native-input-bar");
  await expect(bar.getByRole("button", { name: "取消" })).toBeFocused();
  await bar.getByRole("button", { name: "发送", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("发送这段语音吗");
  expect(app.count("/api/upload/audio")).toBe(0);
  await dialog.getByRole("button", { name: "确认发送" }).click();
  await expect.poll(() => app.count("send_message")).toBe(1);
  expect(app.count("/api/upload/audio")).toBe(1);
  expect(app.messages.at(-1)?.message_type).toBe("audio");
  expect(app.messages.at(-1)?.recipient_member_id ?? null).toBeNull();
});
