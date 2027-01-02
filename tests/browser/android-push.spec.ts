import type { Page } from "@playwright/test";
import { summarizePushEndpoint } from "../../lib/pushEndpointServer";
import { expect, session, test, simulateDeviceLanguage } from "./fixtures";

// Synthetic browser state only. This does not exercise Android Doze or a real push service.
// Production registers after load. Registration and lookup must see the same fake device.
test.use({ userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/135 Mobile" });

test("the Android push badge remains legible at notification size", async ({ page }) => {
  await page.goto("/me");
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
  }, "/ui-icons/notification-badge.png");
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
  await page.goto("/me");
  await expect(page.getByRole("heading", { name: "家庭设置", level: 2 })).toBeVisible();
  expect(saves).toEqual([]);
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
    data: { type: "family-chat:subscription-changed", newEndpoint: "https://example.test/ignored" },
  })));
  await expect.poll(() => saves).toEqual(["https://push.example.test/rotated"]);
});

for (const width of [360, 390, 430]) {
  test(`the Android chat bell renews only this device's rejected endpoint at ${width}px`, async ({ page }) => {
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
      const reg = { active: { postMessage() {} }, pushManager };
      Object.defineProperty(navigator, "serviceWorker", {
        value: Object.assign(new EventTarget(), {
          getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg),
        }),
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

    await page.goto("/chat");
    await page.locator(".chat-push-trigger").click();
    const panel = page.getByRole("dialog");
    const enable = panel.getByRole("button", { name: "开启通知", exact: true });
    const stop = panel.getByRole("button", { name: "停止通知", exact: true });
    await expect(enable).toBeEnabled();
    expect(saves).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await enable.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height >= 44)).toBe(true);
    await enable.click();
    await expect(stop).toBeEnabled();
    expect(await stop.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height >= 44)).toBe(true);
    expect(saves).toEqual([fresh]);
    await stop.click();
    await expect(enable).toBeEnabled();
    expect(stops).toEqual([fresh]);
    expect(saves).toEqual([fresh]);
  });
}

async function chatDevice(page: Page, language = "zh", permission: NotificationPermission = "default") {
  const endpoint = "https://push.example.test/chat-device";
  await page.addInitScript(simulateDeviceLanguage, language);
  await page.addInitScript(({ endpoint, permission }) => {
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
    const reg = { active: { postMessage() {} }, pushManager };
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), {
        getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg),
      }),
    });
  }, { endpoint, permission });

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

for (const admin of [true, false]) {
  test("settings omits language and notification controls and lookups for " + (admin ? "admins" : "members"), async ({ page, app }) => {
    app.activeSession = { ...session, is_admin: admin };
    await chatDevice(page, "zh", "granted");
    const requests: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (/^\/api\/push\/(diagnostics|subscribe|unsubscribe)$|\/get_schedule_reminder_health_for_member$/.test(path)) {
        requests.push(path);
      }
    });
    await page.goto("/me");
    await expect(page.getByRole("heading", { name: "家庭设置", level: 2 })).toBeVisible();
    const safety = page.locator("#privacy-and-safety");
    await expect(safety.getByRole("button", { name: "管理我的数据" })).toBeVisible();
    const actions = page.getByRole("region", { name: "管理员操作", exact: true });
    await expect(actions).toHaveCount(admin ? 1 : 0);
    await expect(actions.getByRole("button", { name: "修改密码", exact: true })).toHaveCount(admin ? 1 : 0);
    await expect(safety.getByRole("heading", { name: "管理员操作" })).toHaveCount(0);
    await expect(page.locator("#settings > #privacy-and-safety + section").getByRole("button", { name: /退出登录/ })).toBeVisible();
    await expect(safety.getByRole("button", { name: /退出登录/ })).toHaveCount(0);
    await expect(page.getByText(/消息与日程通知|通知诊断|本机通知|提醒健康|开启通知|停止通知|^语言$|跟随系统/)).toHaveCount(0);
    await expect(page.getByRole("group", { name: "语言" })).toHaveCount(0);
    await page.evaluate(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    expect(requests).toEqual([]);
    expect(await page.evaluate(() => performance.getEntriesByName("ask-permission").length)).toBe(0);
  });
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
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    await expect(bell).toBeFocused();
    await page.goto("/me");
    const title = { ja: "家族設定", zh: "家庭设置", en: "Family settings" }[language];
    await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
    await expect(page.getByRole("button", { name: stop, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: enable, exact: true })).toHaveCount(0);
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /^(言語|语言|Language)$/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto("/chat");
    await bell.click();
    await expect(turnOff).toBeEnabled();
    expect(saves).toEqual([endpoint, endpoint]);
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
  await page.evaluate(() => {
    Object.defineProperty(Notification, "permission", { value: "granted" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  await expect(panel.getByRole("button", { name: "开启通知", exact: true })).toBeEnabled();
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

test("an album visit leaves the device alone until its bell is opened", async ({ page }) => {
  const { saves, stops } = await chatDevice(page, "zh", "granted");
  let diagnostics = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/push/diagnostics") diagnostics++;
  });
  await page.goto("/album");
  const bell = page.locator(".chat-push-trigger");
  await expect(bell).toBeVisible();
  expect(diagnostics).toBe(0);
  await bell.click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("button", { name: "停止通知" })).toBeEnabled();
  expect(diagnostics).toBe(1);
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  expect(saves).toEqual([]);
  expect(stops).toEqual([]);
  expect(await page.evaluate(() => performance.getEntriesByName("ask-permission").length)).toBe(0);
});
