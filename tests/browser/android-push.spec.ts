import type { Page } from "@playwright/test";
import { summarizePushEndpoint } from "../../lib/pushEndpointServer";
import { expect, session, test } from "./fixtures";

// Synthetic browser state only. This does not exercise Android Doze or a real push service.
// Production registers after load. Registration and lookup must see the same fake device.
test.use({ userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/135 Mobile" });

test("the local test notification uses a transparent Android badge and keeps the color icon", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "Notification", { value: { permission: "granted" } });
    const getRegistration = async () => ({
      pushManager: { getSubscription: async () => null },
      showNotification: async (_title: string, options: NotificationOptions) => {
        Object.assign(window, { testNotification: options });
      },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), { getRegistration, register: getRegistration }),
    });
  });
  await page.goto("/settings");
  await page.getByText("通知诊断", { exact: true }).click();
  await page.getByRole("button", { name: "测试本机通知" }).click();
  await expect(page.getByText("测试通知已发送，请查看通知栏")).toBeVisible();
  const options = await page.evaluate(() => (window as Window & { testNotification?: NotificationOptions }).testNotification);
  expect(options).toMatchObject({ icon: "/icon.png", badge: "/ui-icons/notification-badge.png" });

  // Android discards RGB. Both the glyph and its negative space must survive downscaling.
  const mask = await page.evaluate(async path => {
    const image = new Image();
    image.src = path;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 24;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, 24, 24);
    const alpha = ctx.getImageData(0, 0, 24, 24).data.filter((_, i) => i % 4 === 3);
    return { width: image.naturalWidth, height: image.naturalHeight,
      clear: alpha.filter(a => a < 16).length, solid: alpha.filter(a => a > 240).length };
  }, options!.badge!);
  expect(mask).toMatchObject({ width: 96, height: 96 });
  expect(mask.clear).toBeGreaterThan(100);
  expect(mask.solid).toBeGreaterThan(100);
});

test("subscription rotation reaches an opted-in device outside chat without trusting the hint", async ({ page }) => {
  const key = "family-chat:push-preferences:" + session.family_id + ":" + session.member_id;
  await page.addInitScript(key => {
    const endpoint = "https://push.example.test/rotated";
    const pushManager = { getSubscription: async () => ({ endpoint, expirationTime: null, toJSON: () => ({ endpoint }) }) };
    Object.defineProperty(window, "Notification", { value: { permission: "granted" } });
    const getRegistration = async () => ({ pushManager });
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), { getRegistration, register: getRegistration }),
    });
    localStorage.setItem(key, JSON.stringify({ messagesEnabled: true }));
  }, key);
  const saves: string[] = [];
  await page.route("**/api/push/subscribe", async route => {
    saves.push(route.request().postDataJSON().subscription.endpoint);
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/settings");
  await expect(page.getByText("通知诊断", { exact: true })).toBeVisible();
  expect(saves).toEqual([]);
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
    data: { type: "family-chat:subscription-changed", newEndpoint: "https://example.test/ignored" },
  })));
  await expect.poll(() => saves).toEqual(["https://push.example.test/rotated"]);
});

for (const width of [360, 390, 430]) {
  test(`Android push settings renew only this device's rejected endpoint at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    const old = "https://push.example.test/old";
    const fresh = "https://push.example.test/fresh";
    await page.addInitScript(({ old, fresh }) => {
      let endpoint: string | null = old;
      const makeSubscription = (url: string) => ({
        endpoint: url, expirationTime: null, toJSON: () => ({ endpoint: url }),
        unsubscribe: async () => { endpoint = null; return true; },
      });
      const pushManager = {
        getSubscription: async () => endpoint && makeSubscription(endpoint),
        subscribe: async () => makeSubscription(endpoint ??= fresh),
      };
      Object.defineProperty(window, "Notification", {
        value: { permission: "granted", requestPermission: async () => "granted" },
      });
      const getRegistration = async () => ({ pushManager });
      Object.defineProperty(navigator, "serviceWorker", {
        value: Object.assign(new EventTarget(), { getRegistration, register: getRegistration }),
      });
    }, { old, fresh });

    const saves: string[] = [];
    const stops: string[] = [];
    await page.route("**/api/push/subscribe", async route => {
      saves.push(route.request().postDataJSON().subscription.endpoint);
      await route.fulfill({ json: { ok: true } });
    });
    await page.route("**/api/push/unsubscribe", async route => {
      stops.push(route.request().postDataJSON().endpoint);
      await route.fulfill({ json: { ok: true } });
    });
    await page.route("**/api/push/diagnostics", async route => {
      const active = { enabled: true, messages_enabled: true, disabled_at: null, disabled_reason: null };
      const subscriptions = [
        { ...active, ...summarizePushEndpoint("https://push.example.test/other"), last_notified_at: "2026-02-01T00:00:00Z" },
        { ...active, ...summarizePushEndpoint(old), enabled: false, disabled_reason: "gone", disabled_at: "2026-01-01T00:00:00Z" },
        ...(saves.includes(fresh) && !stops.length ? [{ ...active, ...summarizePushEndpoint(fresh) }] : []),
      ];
      await route.fulfill({ json: { ok: true, subscriptions, presence: null } });
    });

    await page.goto("/settings");
    await page.getByText("通知诊断", { exact: true }).click();
    const enable = page.getByRole("button", { name: "开启通知", exact: true });
    const stop = page.getByRole("button", { name: "停止通知", exact: true });
    await expect(page.getByText(/本机的通知订阅已失效/)).toBeVisible();
    await expect(page.getByText("当前不可用")).toBeVisible();
    await expect(page.getByText("无记录", { exact: true })).toBeVisible();
    await expect(page.getByText(/本机测试只检查通知显示/)).toBeVisible();
    await expect(enable).toBeEnabled();
    expect(saves).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const button of [enable, stop, page.getByRole("button", { name: "测试本机通知" })]) {
      expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height >= 44)).toBe(true);
    }
    await enable.click();
    await expect(page.getByText("已保存到服务器")).toBeVisible();
    await expect(page.getByText(/本机的通知订阅已失效/)).toHaveCount(0);
    await expect(enable).toBeDisabled();
    expect(saves).toEqual([fresh]);
    await stop.click();
    await expect(page.getByText("无订阅", { exact: true })).toBeVisible();
    await expect(stop).toBeDisabled();
    expect(stops).toEqual([fresh]);
    expect(saves).toEqual([fresh]);
  });
}

test("Android push diagnostics can recover from a temporary server failure", async ({ page }) => {
  let failed = true;
  await page.route("**/api/push/diagnostics", route => failed
    ? route.fulfill({ status: 503, json: { error: "offline" } })
    : route.fulfill({ json: { ok: true, subscriptions: [], presence: null } }));
  await page.goto("/settings");
  await expect(page.getByText("状态待确认")).toBeVisible();
  const failure = page.getByRole("status").filter({ hasText: "暂时无法获取通知状态" });
  await expect(failure).toBeVisible();
  failed = false;
  await failure.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByText("通知诊断", { exact: true })).toBeVisible();
  await expect(page.getByText("状态待确认")).toHaveCount(0);
});

test("Android settings distinguish a blocked permission from a stopped subscription and refresh once on wake", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "Notification", {
      value: { permission: "denied", requestPermission: () => { throw new Error("unexpected prompt"); } },
    });
    const getRegistration = async () => ({ pushManager: { getSubscription: async () => null } });
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), { getRegistration, register: getRegistration }),
    });
  });
  let lookups = 0;
  await page.route("**/api/push/diagnostics", route => {
    lookups++;
    return route.fulfill({ json: { ok: true, subscriptions: [], presence: null } });
  });
  await page.goto("/settings");
  const enable = page.getByRole("button", { name: "开启通知", exact: true });
  const localTest = page.getByRole("button", { name: "测试本机通知" });
  await page.getByText("通知诊断", { exact: true }).click();
  await expect(enable).toBeDisabled();
  await expect(localTest).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "权限已关闭" })).toBeVisible();
  const before = lookups;
  await page.evaluate(async () => {
    Object.defineProperty(Notification, "permission", { value: "granted" });
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise(resolve => window.setTimeout(resolve, 15));
    window.dispatchEvent(new Event("focus"));
    await new Promise(resolve => window.setTimeout(resolve, 15));
    window.dispatchEvent(new Event("online"));
  });
  await expect(page.getByRole("status").filter({ hasText: "未开启" })).toBeVisible();
  await expect(enable).toBeEnabled();
  await expect(localTest).toBeEnabled();
  expect(lookups - before).toBe(1);
});

async function chatDevice(page: Page, language = "zh", permission: NotificationPermission = "default") {
  const endpoint = "https://push.example.test/chat-device";
  await page.addInitScript(({ endpoint, language, permission }) => {
    localStorage.setItem("family-chat:language", language);
    // A real device retains permission and its browser subscription across navigations.
    const device = "fixture-chat-push";
    const saved = sessionStorage.getItem(device);
    if (saved) permission = "granted";
    let active = saved ? saved === "on" : permission === "granted";
    const subscription = {
      endpoint, expirationTime: null,
      toJSON: () => ({ endpoint, keys: { p256dh: "B".repeat(64), auth: "A".repeat(22) } }),
      unsubscribe: async () => { active = false; sessionStorage.setItem(device, "off"); return true; },
    };
    Object.defineProperty(window, "Notification", { value: {
      get permission() { return permission; },
      requestPermission: async () => {
        performance.mark("ask-permission");
        permission = "granted";
        return permission;
      },
    } });
    const pushManager = {
      getSubscription: async () => active ? subscription : null,
      subscribe: async () => { active = true; sessionStorage.setItem(device, "on"); return subscription; },
    };
    const reg = { active: {}, pushManager };
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), {
        getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg),
      }),
    });
  }, { endpoint, language, permission });

  const saves: string[] = [];
  const stops: string[] = [];
  let active = permission === "granted";
  await page.route("**/api/push/subscribe", async route => {
    const { subscription, preferences } = route.request().postDataJSON();
    expect(preferences.messagesEnabled).toBe(true);
    saves.push(subscription.endpoint);
    active = true;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/push/unsubscribe", async route => {
    stops.push(route.request().postDataJSON().endpoint);
    active = false;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/push/diagnostics", async route => {
    const enabled = { enabled: true, messages_enabled: true, disabled_at: null, disabled_reason: null };
    const subscriptions = [
      { ...enabled, ...summarizePushEndpoint("https://push.example.test/other-device") },
      ...(active ? [{ ...enabled, ...summarizePushEndpoint(endpoint) }] : []),
    ];
    await route.fulfill({ json: { ok: true, subscriptions, presence: null } });
  });
  return { endpoint, saves, stops };
}

for (const [width, language, label, enable, stop] of [
  [360, "ja", "メッセージと予定の通知", "通知を有効にする", "通知を停止する"],
  [390, "zh", "消息与日程通知", "开启通知", "停止通知"],
  [430, "en", "Message and schedule notifications", "Enable notifications", "Stop notifications"],
] as const) {
  test(`chat bell manages this device without crowding Xiaoya at ${width}px (${language})`, async ({ page, app }) => {
    await page.setViewportSize({ width, height: 740 });
    app.makeMessages(2);
    const { endpoint, saves, stops } = await chatDevice(page, language);
    await page.goto("/chat");
    const bell = page.getByRole("button", { name: label, exact: true });
    await expect(bell).toBeVisible();
    expect(await bell.evaluate(el => {
      const bell = el.getBoundingClientRect();
      const mascot = document.querySelector("header [data-hello]")!.getBoundingClientRect();
      return bell.width >= 44 && bell.height >= 44 && bell.left >= mascot.right &&
        Math.abs(mascot.left + mascot.width / 2 - innerWidth / 2) < 2 &&
        document.documentElement.scrollWidth <= innerWidth;
    })).toBe(true);

    const input = page.getByRole("textbox");
    await input.fill("保留草稿");
    await bell.press("Enter");
    const panel = page.getByRole("dialog", { name: label });
    const turnOn = panel.getByRole("button", { name: enable, exact: true });
    const turnOff = panel.getByRole("button", { name: stop, exact: true });
    await expect(turnOn).toBeVisible();
    expect(await page.evaluate(() => performance.getEntriesByName("ask-permission").length)).toBe(0);
    expect(saves).toEqual([]);
    await turnOn.click();
    await expect(turnOff).toBeEnabled();
    expect(saves).toEqual([endpoint]);
    await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
    await bell.click();
    await turnOff.click();
    await expect(turnOn).toBeEnabled();
    expect(stops).toEqual([endpoint]);
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue("保留草稿");
    expect(app.count("send_message")).toBe(0);

    await page.reload();
    await bell.click();
    await expect(turnOn).toBeEnabled();
    expect(saves).toEqual([endpoint]);
    await turnOn.click();
    await expect(turnOff).toBeEnabled();
    expect(saves).toEqual([endpoint, endpoint]);
    await page.keyboard.press("Escape");
    await page.goto("/settings");
    await expect(page.getByRole("button", { name: stop, exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: enable, exact: true })).toBeDisabled();
  });
}

test("changing device notifications keeps important notices, focus and the draft intact", async ({ page, app }) => {
  app.makeMessages(3);
  app.notices = [{ id: "50000000-0000-4000-8000-000000000001", messageId: app.messages[0].id }];
  const { endpoint, saves, stops } = await chatDevice(page);
  await page.goto("/chat");
  const bell = page.locator(".chat-notice-trigger");
  await expect(bell).toContainText("1");
  await page.getByRole("textbox").fill("草稿");
  await bell.click();
  const panel = page.getByRole("dialog");
  const enable = panel.getByRole("button", { name: "开启通知", exact: true });
  const stop = panel.getByRole("button", { name: "停止通知", exact: true });
  await expect(panel.getByText("消息与日程通知", { exact: true })).toBeVisible();
  await enable.click();
  await expect(stop).toBeFocused();
  await expect(panel).toContainText("已开启");
  await stop.click();
  await expect(enable).toBeFocused();
  await expect(panel).toContainText("未开启");
  expect(saves).toEqual([endpoint]);
  expect(stops).toEqual([endpoint]);
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await panel.getByRole("button", { name: /回归消息 1/ }).click();
  await expect(page.locator("[data-message-id]").first()).toBeFocused();
  await expect(page.locator(".chat-push-trigger")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveValue("草稿");
  expect(app.count("remove_important_notification")).toBe(0);
});

test("a blocked chat bell explains how to restore permission without requesting it", async ({ page }) => {
  const { saves, stops } = await chatDevice(page, "zh", "denied");
  await page.goto("/chat");
  await page.locator(".chat-push-trigger").click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("通知权限已被拒绝");
  await expect(panel.getByRole("button", { name: /开启通知|停止通知/ })).toHaveCount(0);
  expect(await page.evaluate(() => performance.getEntriesByName("ask-permission").length)).toBe(0);
  expect([...saves, ...stops]).toEqual([]);
});

test("a failed stop keeps the current subscription and a retry stops only this device", async ({ page }) => {
  const { endpoint, saves, stops } = await chatDevice(page, "zh", "granted");
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let attempts = 0;
  await page.route("**/api/push/unsubscribe", async route => {
    attempts++;
    await wait;
    await route.fulfill({ status: 503, json: { ok: false } });
  }, { times: 1 });
  await page.goto("/chat");
  const bell = page.locator(".chat-push-trigger");
  await bell.click();
  const panel = page.getByRole("dialog");
  const stop = panel.getByRole("button", { name: "停止通知", exact: true });
  try {
    await stop.click();
    await expect(stop).toBeDisabled();
    await page.keyboard.press("Escape");
    await bell.click();
    await expect(stop).toBeDisabled();
    await stop.dispatchEvent("click");
    await expect.poll(() => attempts).toBe(1);
  } finally {
    release();
  }
  await expect(panel.getByRole("alert")).toContainText("无法停止推送通知");
  await expect(stop).toBeEnabled();
  expect(stops).toEqual([]);
  await stop.click();
  await expect(panel).toContainText("未开启");
  expect(stops).toEqual([endpoint]);
  expect(saves).toEqual([]);
});

test("checking an unknown chat push state never re-subscribes an active device", async ({ page }) => {
  const { saves, stops } = await chatDevice(page, "zh", "granted");
  let fail = true;
  await page.route("**/api/push/diagnostics", async route => {
    if (fail) await route.fulfill({ status: 503, json: { ok: false } });
    else await route.fallback();
  });
  await page.goto("/chat");
  await page.locator(".chat-push-trigger").click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("状态待确认");
  await expect(panel.getByRole("button", { name: "开启通知" })).toHaveCount(0);
  fail = false;
  await panel.getByRole("button", { name: "重新检查" }).click();
  await expect(panel).toContainText("已开启");
  await expect(panel.getByRole("button", { name: "停止通知" })).toBeEnabled();
  expect([...saves, ...stops]).toEqual([]);
});

test("chat bell offers home screen instructions on iOS Safari without losing important notices", async ({ page, app }) => {
  app.makeMessages(1);
  app.notices = [{ id: "50000000-0000-4000-8000-000000000001", messageId: app.messages[0].id }];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1" });
  });
  await page.setViewportSize({ width: 360, height: 420 });
  await page.goto("/chat");
  await page.locator(".chat-notice-trigger").click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("添加到主屏幕");
  await expect(panel.getByRole("button", { name: "开启通知" })).toHaveCount(0);
  await expect(panel.getByRole("listitem")).toBeInViewport();
  await panel.getByRole("button", { name: /回归消息 1/ }).click();
  await expect(page.locator("[data-message-id]").first()).toBeFocused();
});
