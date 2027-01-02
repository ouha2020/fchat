import type { Page } from "@playwright/test";
import { test, expect, openChatSearch, otherMemberId, session, simulateDeviceLanguage } from "./fixtures";

const greet = "和小芽说话";
const chatTools = ["图片", "位置", "悄悄话", "家庭助理"];

async function addressXiaoya(page: Page) {
  await page.getByRole("button", { name: greet }).click();
}

function wouldWarnOnUnload(page: Page) {
  return page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
}

async function checkChatColors(page: Page) {
  await expect(page.getByRole("log")).toHaveCSS("background-color", "rgb(248, 247, 243)");
  await expect(page.locator("header")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.locator(".chat-family-trigger")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".chat-compose-pill")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator('[data-chat-text="family"]').first()).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator('[data-chat-text="mine"]').first()).toHaveCSS("background-color", "rgb(216, 237, 179)");
}

test("the family menu opens members and guards private drafts alongside the five chat controls", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  const field = page.getByRole("textbox");
  const family = page.getByRole("button", { name: /家庭菜单/ });
  const header = page.locator("header");
  await expect(family).toBeVisible();
  await expect(header.getByRole("button", { name: "查找聊天" })).toHaveCount(0);
  const dock = page.getByRole("navigation", { name: "家庭导航" });
  await expect(dock.getByRole("button", { name: "聊天", exact: true })).toHaveAttribute("aria-current", "page");
  expect(await dock.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href"))))
    .toEqual(["/album", "/schedule", "/notes", "/me"]);
  const plus = page.getByRole("button", { name: "更多操作" });
  const mic = page.getByRole("button", { name: "录制语音" });
  const send = page.getByRole("button", { name: "发送", exact: true });
  await expect(plus).toBeEnabled();
  await plus.click();
  const tools = page.getByRole("menuitem");
  await expect(tools).toHaveText(chatTools);
  await expect(tools.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tools.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(tools.last()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(tools.nth(2)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "选择悄悄话对象" })).toBeVisible();
  await expect(tools).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(plus).toBeFocused();
  await expect(header).not.toContainText("悄悄话");
  await expect(header.getByRole("button", { name: /悄悄话/ })).toHaveCount(0);
  await expect(mic).toBeEnabled();
  await expect(send).toHaveCount(0);
  expect((await plus.boundingBox())!.x).toBeLessThan((await field.boundingBox())!.x);
  expect((await field.boundingBox())!.x).toBeLessThan((await mic.boundingBox())!.x);
  await family.press("Enter");
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("heading")).toHaveText(session.family_name);
  await expect(menu).not.toContainText("家庭设置");
  await expect(menu).not.toContainText("邀请家人");
  const members = menu.getByRole("link", { name: "家庭成员", exact: true });
  await expect(members).toHaveAttribute("href", "/members");
  await expect(menu.getByRole("link")).toHaveCount(1);
  await expect(menu).not.toContainText(session.family_code);
  await expect(menu).not.toContainText(/聊天背景|设为背景/);
  await page.keyboard.press("Escape");
  // Native dialogs restore focus before the queued close event unmounts them.
  await expect(page.locator("dialog.chat-family-menu")).toHaveCount(0);
  await expect(family).toBeFocused();
  await family.press("Enter");
  await expect(menu.getByRole("button", { name: "取消", exact: true })).toBeFocused();
  const refresh = menu.getByRole("button", { name: "刷新", exact: true });
  const search = menu.getByRole("button", { name: "查找聊天", exact: true });
  for (const action of [members, search, refresh]) {
    await page.keyboard.press("Tab");
    await expect(action).toBeFocused();
  }
  await page.keyboard.press("Shift+Tab");
  await expect(search).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("searchbox")).toBeFocused();
  await expect(page.getByRole("searchbox")).toHaveAttribute("placeholder", "查找聊天");
  await page.getByRole("searchbox").press("Escape");
  await expect(family).toBeFocused();
  await plus.click();
  await page.getByRole("menuitem", { name: "悄悄话" }).click();
  await page.getByRole("button", { name: "回归家人" }).click();
  await expect(header.getByText("悄悄话", { exact: true })).toBeVisible();
  await expect(header.getByRole("button", { name: /悄悄话/ })).toHaveCount(0);
  await expect(field).toHaveAccessibleName(/回归家人/);
  await field.fill("私密草稿");
  await expect(send).toBeEnabled();
  await family.click();
  page.once("dialog", dialog => dialog.dismiss());
  await members.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(family).toBeFocused();
  await expect(field).toHaveValue("私密草稿");
  await expect(page).toHaveURL(/whisper=/);
  await send.click();
  await expect(field).toHaveValue("");
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: "私密草稿" });
  expect(app.count("send_message")).toBe(1);
});

test("plus shortcuts share Xiaoya drafts and the private picker without sending or changing audiences", async ({ page, app }) => {
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const plus = page.getByRole("button", { name: "更多操作" });
  const exitAssistant = page.getByRole("button", { name: "退出家庭助理" });
  const assistant = page.getByRole("menuitem", { name: "和家庭助理说话" });
  const whisper = page.getByRole("menuitem", { name: "悄悄话" });
  await input.fill("家庭草稿");
  await plus.click();
  await assistant.click();
  await expect(exitAssistant).toContainText("@小芽");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(plus).toBeDisabled();
  await expect(whisper).toHaveCount(0);
  await input.fill("小芽草稿");
  await exitAssistant.click();
  await expect(input).toHaveValue("家庭草稿");
  await addressXiaoya(page);
  await expect(input).toHaveValue("小芽草稿");
  await exitAssistant.click();
  await input.clear();
  await plus.click();
  await whisper.click();
  await expect(page.getByRole("dialog", { name: "选择悄悄话对象" })).toHaveCount(1);
  await page.getByRole("button", { name: "回归家人" }).click();
  await expect(page.getByRole("textbox", { name: /回归家人/ })).toBeFocused();
  const text = "@小芽 明天8点提醒我带伞";
  await input.fill(text);
  await plus.click();
  await expect(assistant).toBeDisabled();
  await whisper.click();
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  await expect(plus).toBeFocused();
  await expect(input).toHaveValue(text);
  expect(app.count("send_message")).toBe(0);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: text });
  expect(app.count("send_message")).toBe(1);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await plus.click();
  await assistant.click();
  await expect(input).toHaveValue("小芽草稿");
});

test("plus menu keeps long labels and touch targets inside a narrow chat at larger font sizes", async ({ page }) => {
  await page.addInitScript(simulateDeviceLanguage, "en-US");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "More actions" }).click();
  const tools = page.getByRole("menuitem");
  await expect(tools).toHaveText(["Photo", "Location", "Whisper", "Assistant"]);
  for (const [scale, rows] of [[125, 1], [150, 2]]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);
    await expect.poll(() => tools.evaluateAll(items => {
      const tops = new Set<number>();
      for (const item of items) {
        const box = item.getBoundingClientRect();
        if (item.scrollWidth > item.clientWidth + 1 || box.left < 0 || box.right > innerWidth ||
            box.width < 44 || box.height < 44 || !item.contains(document.elementFromPoint(
              box.left + box.width / 2, box.top + box.height / 2))) return 0;
        tops.add(box.top);
      }
      return tops.size;
    })).toBe(rows);
  }
});

test("members use the bottom profile for settings without invitations or admin actions", async ({ page, app }) => {
  app.activeSession = { ...session, is_admin: false };
  await page.goto("/chat");
  const family = page.getByRole("button", { name: /家庭菜单/ });
  await expect(family).toBeVisible();
  const initial = app.count("list_family_members_for_member");
  await page.locator("header").dispatchEvent("dblclick");
  await family.click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("link", { name: "家庭成员", exact: true })).toBeVisible();
  await expect(menu).not.toContainText("家庭设置");
  await expect(menu.getByRole("button", { name: "查找聊天", exact: true })).toBeVisible();
  await expect(menu).not.toContainText("邀请家人");
  expect(app.count("list_family_members_for_member")).toBe(initial);
  await menu.getByRole("button", { name: /刷新/ }).click();
  await expect.poll(() => app.count("list_family_members_for_member")).toBe(initial + 1);
  await page.locator('.chat-dock a[href="/me"]').click();
  await expect(page.getByRole("heading", { name: "家庭设置" })).toBeVisible();
  await expect(page.getByRole("button", { name: /显示家庭代码|复制邀请文案/ })).toHaveCount(0);
});

test("a reduced visual viewport leaves the chat draft visible and restores the dock", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  const field = page.getByRole("textbox");
  const dock = page.locator(".chat-dock");
  const hello = page.getByRole("button", { name: greet });
  const resize = (height: number | null) => page.evaluate(value => {
    const viewport = window.visualViewport!;
    if (value === null) Reflect.deleteProperty(viewport, "height");
    else Object.defineProperty(viewport, "height", { configurable: true, value });
    viewport.dispatchEvent(new Event("resize"));
  }, height);
  await field.fill("保留输入中的文字");
  await expect(dock).toBeVisible();
  await resize(390);
  await expect(dock).toBeHidden();
  expect((await hello.boundingBox())!.height).toBeLessThanOrEqual(48);
  const box = (await field.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(390);
  await resize(null);
  await expect(dock).toBeVisible();
  await expect(field).toHaveValue("保留输入中的文字");
  expect(app.count("send_message")).toBe(0);
});

test("jump to latest appears once, including when the keyboard hides navigation", async ({ page, app }) => {
  app.makeMessages(80);
  await page.goto("/chat");
  const history = page.getByRole("log");
  const last = history.locator("[data-message-id]").last();
  await expect(last).toBeInViewport();
  const latest = page.getByRole("button", { name: "回到最新消息" });
  await history.evaluate(node => {
    node.dispatchEvent(new WheelEvent("wheel"));
    node.scrollTop = node.scrollHeight / 2;
  });
  await expect(latest).toHaveCount(1);
  await expect(page.locator(".chat-dock").getByRole("button", { name: "回到最新消息" })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, value: 390 });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator(".chat-dock")).toBeHidden();
  await expect(latest).toHaveCount(1);
  await latest.click();
  await expect(last).toBeInViewport();
  await expect(history).toBeFocused();
  await expect(latest).toHaveCount(0);
  expect(app.count("send_message")).toBe(0);
});

test("reading history cancels a queued jump before the browser delivers scroll", async ({ page, app }) => {
  app.makeMessages(80);
  await page.goto("/chat");
  const history = page.getByRole("log");
  const last = history.locator("[data-message-id]").last();
  await expect(last).toBeInViewport();
  await history.evaluate(node => {
    node.dispatchEvent(new WheelEvent("wheel", { deltaY: -500 }));
    node.scrollTop = node.scrollHeight / 2;
  });
  const latest = page.getByRole("button", { name: "回到最新消息" });
  await expect(latest).toBeVisible();

  // The wheel arrives in the same frame as the queued jump. The native
  // scroll event won't run until the next frame, too late to cancel it.
  const keptPosition = await latest.evaluate(async button => {
    if (!(button instanceof HTMLButtonElement)) throw new Error("Expected the jump button");
    const log = document.querySelector<HTMLElement>("[data-chat-scroll]")!;
    const target = Math.round(log.scrollHeight / 3);
    requestAnimationFrame(() => {
      log.dispatchEvent(new WheelEvent("wheel", { deltaY: -500 }));
      log.scrollTop = target;
    });
    button.click();
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    return Math.abs(log.scrollTop - target) <= 1;
  });
  expect(keptPosition).toBe(true);
  await expect(latest).toHaveCount(1);
  await expect(last).not.toBeInViewport();
});

test.describe("Xiaoya's Christmas coat", () => {
  test.use({ timezoneId: "Asia/Tokyo" });
  const regular = "/xiaoya-poses.webp";
  const christmas = "/ui-icons/xiaoya-christmas.webp";

  test("changes at local midnight on Dec 23 and Dec 27 without disturbing a draft", async ({ page, app }) => {
    const downloads: string[] = [];
    page.on("request", request => {
      if (request.url().endsWith(christmas)) downloads.push(request.url());
    });
    await page.clock.install({ time: new Date("2026-12-22T23:58:00+09:00") });
    await page.goto("/chat");
    const portrait = page.getByRole("button", { name: greet }).locator("img");
    const input = page.getByRole("textbox");
    await expect(portrait).toHaveJSProperty("naturalWidth", 864);
    await input.fill("待发送的家庭草稿");
    await page.clock.pauseAt(new Date("2026-12-22T23:59:59+09:00"));
    await expect(portrait).toHaveAttribute("src", regular);
    expect(downloads).toHaveLength(0);

    await page.clock.fastForward(1000);
    await expect(portrait).toHaveAttribute("src", christmas);
    await expect(portrait).toHaveJSProperty("naturalWidth", 864);
    await page.clock.fastForward(4 * 86400000 - 1);
    await expect(portrait).toHaveAttribute("src", christmas);
    await page.clock.fastForward(1);
    await expect(portrait).toHaveAttribute("src", regular);
    await expect(input).toHaveValue("待发送的家庭草稿");
    await expect(input).toBeFocused();
    expect(app.count("send_message")).toBe(0);
  });

  test("rechecks the season on resume and keeps the outfit with reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2027-12-25T09:00:00+09:00"));
    await page.goto("/chat");
    const hero = page.getByRole("button", { name: greet });
    await expect(hero.locator("img")).toHaveAttribute("src", christmas);
    await page.getByRole("button", { name: "更多操作" }).click();
    const wave = page.getByRole("menuitem").locator('[data-pose="wave"] img');
    await expect(wave).toHaveAttribute("src", christmas);
    expect(await hero.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.clock.setFixedTime(new Date("2027-12-27T00:10:00+09:00"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(hero.locator("img")).toHaveAttribute("src", regular);
    await expect(wave).toHaveAttribute("src", regular);
  });

  test("a missing Christmas image falls back to the original poses", async ({ page, app }) => {
    await page.clock.setFixedTime(new Date("2026-12-24T12:00:00+09:00"));
    await page.route("**" + christmas, route => route.abort());
    const requested = page.waitForRequest("**" + christmas);
    await page.goto("/chat");
    await requested;
    const hero = page.getByRole("button", { name: greet });
    await expect(hero.locator("img")).toHaveAttribute("src", regular);
    await expect(hero.locator("img")).toHaveJSProperty("naturalWidth", 864);
    await hero.click();
    await expect(hero.locator('[data-pose="smile"]')).toBeVisible();
    expect(app.count("send_message")).toBe(0);
  });
});

test("Xiaoya moves on her own while idle without taking focus or addressing the assistant", async ({ page, app }) => {
  app.makeMessages(2);
  await page.clock.install({ time: new Date("2026-12-23T01:00:00Z") });
  await page.goto("/chat");
  const hello = page.getByRole("button", { name: greet });
  const motion = hello.locator("[data-motion]");
  const input = page.getByRole("textbox");
  await expect(hello.locator('[data-enter="true"]')).toBeVisible();
  await expect(page.getByRole("log").locator("[data-message-id]").last()).toBeInViewport();
  const before = await hello.boundingBox();
  // Each jump fires a pending timeout at most once, including the shortest blink.
  await page.clock.pauseAt(new Date("2026-12-23T01:01:00Z"));
  await page.clock.fastForward(2500);
  await page.clock.fastForward(9200);
  await expect(motion).toHaveAttribute("data-motion", /^(blink|double|sway|tilt)$/);
  expect(await motion.evaluate(el => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
  await expect(hello).toHaveText("小芽");
  await expect(input).not.toBeFocused();
  expect(await hello.boundingBox()).toEqual(before);

  await input.fill("留在家庭里的草稿");
  await expect(motion).toHaveCount(0);
  await page.clock.fastForward(4500);
  await expect(motion).toHaveCount(0);
  await input.dispatchEvent("compositionstart");
  await page.clock.fastForward(9200);
  await expect(motion).toHaveCount(0);
  await input.dispatchEvent("compositionend");
  await page.clock.fastForward(9200);
  await expect(motion).toBeVisible();
  await page.getByRole("log").dispatchEvent("wheel", { deltaY: -100 });
  await expect(motion).toHaveCount(0);
  await page.clock.fastForward(9200);
  await expect(motion).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(9200);
  await expect(motion).toHaveCount(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(9200);
  await expect(motion).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(motion).toHaveCount(0);
  await page.clock.fastForward(9200);
  await expect(motion).toHaveCount(0);
  await expect(input).toHaveValue("留在家庭里的草稿");
  await expect(input).toBeFocused();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toHaveCount(0);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("Xiaoya enters, greets without sending, and keeps assistant and family drafts separate", async ({ page, app }) => {
  app.makeMessages(5);
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const hello = page.getByRole("button", { name: greet });
  const more = page.getByRole("button", { name: "更多操作" });
  const voice = page.getByRole("button", { name: "录制语音" });
  await checkChatColors(page);
  await input.fill("家庭草稿");
  await expect(hello.locator("img")).toHaveJSProperty("naturalWidth", 864);
  expect(await hello.locator("img").evaluate(img =>
    img.clientWidth / img.closest("[data-pose]")!.clientWidth)).toBeCloseTo(3, 1);
  await expect.poll(() => hello.evaluate(el => el.getAnimations({ subtree: true })
    .some(animation => animation.effect?.getTiming().duration === 1450))).toBe(true);
  const log = page.getByRole("log");
  const before = await hello.boundingBox();
  await hello.click();
  await expect(hello.locator('[data-pose="smile"]')).toBeVisible();
  await expect(hello).toHaveText("我在呀");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(more).toBeDisabled();
  await expect(voice).toBeDisabled();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toContainText("@小芽");
  await expect(page.locator("header")).not.toContainText("悄悄话");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
  await expect(page).not.toHaveURL(/keeper/);
  await expect(hello).toHaveText("小芽");
  expect(await hello.boundingBox()).toEqual(before);
  await openChatSearch(page);
  await expect(hello).toHaveCount(0);
  await page.getByRole("searchbox").press("Escape");
  await expect(hello).toBeVisible();
  await expect(hello.locator('[data-enter="true"]')).toHaveCount(0);
  const navBefore = await hello.boundingBox();
  await addressXiaoya(page);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toContainText("@小芽");
  await expect(page).not.toHaveURL(/keeper/);
  await checkChatColors(page);
  expect(await hello.boundingBox()).toEqual(navBefore);
  const example = page.getByRole("button", { name: "填入提醒示例" });
  await example.click();
  await expect(input).toHaveValue("明天 8 点提醒我带伞");
  // The family draft still needs protection while the example is visible.
  expect(await wouldWarnOnUnload(page)).toBe(true);
  await expect(example).toBeDisabled();
  await expect(voice).toBeDisabled();
  await expect(more).toBeDisabled();
  await input.press("Escape");
  await expect(input).toHaveValue("家庭草稿");
  await expect(voice).toBeEnabled();
  await expect(more).toBeEnabled();
  await expect(page).not.toHaveURL(/keeper/);
  await addressXiaoya(page);
  await expect(input).toHaveValue("明天 8 点提醒我带伞");
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
  await input.press("Enter");
  await expect(log.locator("[data-message-id]").filter({ hasText: "带伞" })).toContainText("待确认");
  await expect(input).toHaveValue("家庭草稿");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("confirm_assistant_action_card")).toBe(0);
});

test("closing an untouched assistant example lets the member open the album without a draft warning", async ({ page, app }) => {
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const warnings: string[] = [];
  page.on("dialog", async dialog => {
    warnings.push(dialog.message());
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "和家庭助理说话" }).click();
  await page.getByRole("button", { name: "填入提醒示例" }).click();
  await expect(input).toHaveValue("明天 8 点提醒我带伞");
  await page.getByRole("button", { name: "退出家庭助理" }).click();
  await expect(input).toHaveValue("");
  expect(await wouldWarnOnUnload(page)).toBe(false);
  await page.locator('.chat-dock a[href="/album"]').click();
  expect(warnings).toEqual([]);
  await expect(page).toHaveURL(/\/album$/);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("an edited assistant example remains protected even if the original wording is restored", async ({ page }) => {
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  await addressXiaoya(page);
  await page.getByRole("button", { name: "填入提醒示例" }).click();
  const example = await input.inputValue();
  await input.fill(example + "。");
  await input.fill(example);
  await input.press("Escape");
  await expect(input).toHaveValue("");
  const warning = page.waitForEvent("dialog");
  const navigation = page.locator('.chat-dock a[href="/album"]').click();
  const dialog = await warning;
  await dialog.dismiss();
  await navigation;
  expect(dialog.message()).toContain("未发送的内容");
  await expect(page).toHaveURL(/\/chat$/);
  await addressXiaoya(page);
  await expect(input).toHaveValue(example);
});

test("Xiaoya preserves the member's wallpaper and original light overlay", async ({ page, app }) => {
  app.makeMessages(4);
  const image = app.messages[1];
  const mediaRef = `storage://chat-images/family/${session.family_id}/fixture.png`;
  Object.assign(image, { message_type: "image", image_url: mediaRef, content: null });
  await page.addInitScript(({ key, preference }) => localStorage.setItem(key, preference), {
    key: `family-chat:background:${session.family_id}:${session.member_id}`,
    preference: JSON.stringify({ mediaRef, messageId: image.id }),
  });
  await page.goto("/chat");
  const log = page.getByRole("log");
  await expect(log).toHaveCSS("background-image", /linear-gradient\(rgba\(247, 246, 242, 0\.78\).*url\(/);
  const background = await log.evaluate(el => getComputedStyle(el).backgroundImage);
  const header = page.locator("header");
  await expect.poll(() => log.evaluate(el => Math.abs(
    el.getBoundingClientRect().top - document.querySelector("header")!.getBoundingClientRect().top,
  ))).toBeLessThan(1);
  await expect(header).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await addressXiaoya(page);
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  await expect(log).toHaveCSS("background-image", background);
  await page.getByRole("textbox").press("Escape");
  await expect(page.getByRole("button", { name: "录制语音" })).toBeEnabled();
  await expect(log).toHaveCSS("background-image", background);
  await page.getByRole("button", { name: /家庭菜单/ }).click();
  const menu = page.getByRole("dialog");
  await expect(menu).not.toContainText(/聊天背景|设为背景/);
  await expect(menu).not.toContainText("家庭设置");
  await page.keyboard.press("Escape");
  await page.locator('.chat-dock a[href="/me"]').click();
  await expect(page.getByRole("button", { name: "恢复默认背景" })).toBeVisible();
});

test("typed Xiaoya addresses cannot send text to family, even on retry or a late response", async ({ page, app }) => {
  const card = app.hold("create_assistant_action_cards_batch");
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const exit = page.getByRole("button", { name: "退出家庭助理" });
  await input.fill("@小芽");
  await expect(exit).toBeVisible();
  await expect(page.getByRole("button", { name: "更多操作" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "录制语音" })).toBeDisabled();
  await input.press("Enter");
  await expect(page.getByText(/家庭助理需要明确时间/)).toBeVisible();
  await expect(input).toHaveValue("@小芽");
  await input.fill("明天 8 点提醒我带伞");
  await input.press("Enter");
  await card.arrived;
  await input.fill("第二条草稿");
  card.release();
  await expect(page.getByRole("log")).toContainText("带伞");
  await expect(exit).toBeEnabled();
  await expect(input).toHaveValue("第二条草稿");
  await exit.click();
  await expect(input).toHaveValue("");
  await addressXiaoya(page);
  await expect(input).toHaveValue("第二条草稿");
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("confirm_assistant_action_card")).toBe(0);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("/api/push/send-message-notification")).toBe(0);
});

test("typed Xiaoya keeps edited text separate from a parked draft and private replies", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const exit = page.getByRole("button", { name: "退出家庭助理" });
  await addressXiaoya(page);
  await input.fill("先前的草稿");
  await exit.click();
  await input.fill("@Sprout: 新的请求");
  await input.fill("改过的请求");
  await expect(exit).toBeVisible();
  await expect(page.getByRole("button", { name: "更多操作" })).toBeDisabled();
  await page.getByRole("log").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "私下回复 回归家人" }).click();
  await expect(page.getByText(/请先点 × 退出小芽/)).toBeVisible();
  await expect(page).not.toHaveURL(/whisper/);
  for (const action of ["取消", "放弃草稿"]) {
    await exit.click();
    await page.getByRole("dialog").getByRole("button", { name: action }).click();
    if (action === "取消") await expect(input).toHaveValue("改过的请求");
  }
  await expect(input).toHaveValue("");
  await addressXiaoya(page);
  await expect(input).toHaveValue("先前的草稿");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("typed Xiaoya creates a confirmation card, the same text in a whisper stays literal", async ({ page, app }) => {
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const command = "＠小芽：明天 8 点提醒我带伞";
  await input.fill(command);
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("待确认");
  await expect(input).toHaveValue("");
  expect(app.count("send_message")).toBe(0);
  await page.goto("/chat?whisper=" + otherMemberId);
  await input.fill(command);
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toHaveCount(0);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: command });
  expect(app.count("send_message")).toBe(1);
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("confirm_assistant_action_card")).toBe(0);
});

test("Xiaoya never returns a newer sentence to family chat when a slow card arrives", async ({ page, app }) => {
  const card = app.hold("create_assistant_action_cards_batch");
  await page.goto("/chat?keeper=1");
  const input = page.getByRole("textbox");
  await page.getByRole("button", { name: "填入提醒示例" }).click();
  await input.press("Enter");
  await card.arrived;
  await input.fill("还有另一件事");
  await input.press("Enter");
  card.release();
  await expect(page.getByRole("log").locator("[data-message-id]").filter({ hasText: "带伞" })).toContainText("待确认");
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  await expect(page).not.toHaveURL(/keeper=1/);
  await expect(input).toHaveValue("还有另一件事");
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await addressXiaoya(page);
  await expect(input).toHaveValue("还有另一件事");
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("send_message")).toBe(0);
});

test("Xiaoya lets the user retry a rejected card without publishing a chat message", async ({ page, app }) => {
  // Reject before the fixture mutates its message list. The service retries
  // once with the same batch id before exposing an error to the composer.
  const rejected: string[] = [];
  await page.route("http://127.0.0.1:4319/rest/v1/rpc/create_assistant_action_cards_batch", route => {
    if (route.request().method() !== "POST" || rejected.length === 2) return route.fallback();
    rejected.push(route.request().postDataJSON().p_batch_request_id);
    return route.fulfill({ status: 400, json: { message: "fixture-rejected" },
      headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/chat?keeper=1");
  const input = page.getByRole("textbox");
  await page.getByRole("button", { name: "填入提醒示例" }).click();
  await input.press("Enter");
  await expect(page.getByText(/家庭助理卡片创建失败/)).toBeVisible();
  expect(rejected).toHaveLength(2);
  expect(rejected[0]).toBeTruthy();
  expect(rejected[1]).toBe(rejected[0]);
  expect(app.messages).toHaveLength(0);
  await expect(input).toHaveValue("明天 8 点提醒我带伞");
  expect(await wouldWarnOnUnload(page)).toBe(true);
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  await expect(page).not.toHaveURL(/keeper=1/);
  await input.press("Enter");
  await expect(page.getByRole("log").locator("[data-message-id]").filter({ hasText: "带伞" })).toContainText("待确认");
  await expect(input).toHaveValue("");
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("confirm_assistant_action_card")).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

test("Xiaoya cannot take over a whisper or copy its draft from a mixed link", async ({ page, app }) => {
  await page.goto("/chat?keeper=1&whisper=" + otherMemberId);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: greet })).toHaveCount(0);
  const input = page.getByRole("textbox");
  await input.fill("只给家人看");
  await page.getByRole("button", { name: "更多操作" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(chatTools);
  await expect(page.getByRole("menuitem", { name: "和家庭助理说话" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  await expect(input).toHaveValue("只给家人看");
  await expect(page).toHaveURL(/whisper=/);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: "只给家人看" });
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await expect(page).not.toHaveURL(/keeper|whisper/);
  await expect(page.getByRole("button", { name: greet })).toBeVisible();
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("Xiaoya keeps its draft when privately replying with an explicitly confirmed family draft", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  await input.fill("家庭草稿");
  await addressXiaoya(page);
  await input.fill("小芽草稿");
  for (const action of ["取消", "更换对象"]) {
    await page.getByRole("log").focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "私下回复 回归家人" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("家庭聊天里还有一段草稿");
    await expect(dialog).toContainText("给小芽的草稿会单独保留");
    await dialog.getByRole("button", { name: action, exact: true }).click();
    if (action === "取消") await expect(input).toHaveValue("小芽草稿");
  }
  await expect(page.getByRole("textbox", { name: /回归家人/ })).toHaveValue("家庭草稿");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: "家庭草稿" });
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await addressXiaoya(page);
  await expect(input).toHaveValue("小芽草稿");
  expect(app.count("send_message")).toBe(1);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("Xiaoya keeps the assistant draft separate when opening a notification target", async ({ page, app }) => {
  app.makeMessages(200);
  const target = app.messages[20].id;
  await page.goto("/chat?keeper=1");
  const input = page.getByRole("textbox");
  await expect(page.getByRole("button", { name: greet })).toBeVisible();
  await input.fill("小芽草稿");
  await page.evaluate(({ familyId, messageId }) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "family-chat:push-received", familyId, messageId, openedFromNotification: true },
    }));
  }, { familyId: session.family_id, messageId: target });
  await expect(page.locator(`[data-message-id="${target}"]`)).toBeInViewport();
  await expect(page.getByRole("button", { name: greet })).toBeVisible();
  await expect(input).toHaveValue("小芽草稿");
  await input.press("Escape");
  await expect(input).toHaveValue("");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("Xiaoya respects reduced motion, keyboard activation and composition", async ({ page, app }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/members");
  await page.getByRole("link", { name: "和家庭助理说话" }).press("Enter");
  await expect(page.getByRole("textbox")).toHaveAccessibleName("对小芽说…");
  const hello = page.getByRole("button", { name: greet });
  await expect(hello.locator('[data-enter="true"]')).toBeVisible();
  expect(await hello.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await hello.press("Enter");
  await expect(hello.locator('[data-pose="smile"]')).toBeVisible();
  const input = page.getByRole("textbox");
  await input.fill("明天八点");
  await input.dispatchEvent("compositionstart");
  await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: false });
  await input.dispatchEvent("compositionend");
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  await expect(page).not.toHaveURL(/keeper=1/);
  await expect(input).toHaveValue("明天八点");
  await openChatSearch(page);
  await page.getByRole("searchbox").press("Escape");
  await expect(page.getByRole("button", { name: /家庭菜单/ })).toBeFocused();
  await expect(input).toHaveValue("明天八点");
  await page.getByRole("button", { name: "退出家庭助理" }).press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
});

test("messages scroll through the transparent header while keyboard targets and the first row stay clear", async ({ page, app }) => {
  app.makeMessages(28);
  await page.goto("/chat");
  const log = page.getByRole("log");
  const header = page.locator("header");
  const rows = log.locator("[data-message-id]");
  await expect(rows.last()).toBeInViewport();
  const bubble = rows.nth(9).locator('[data-chat-text="family"]');
  await bubble.evaluate(el => {
    const list = el.closest("[data-chat-scroll]")!;
    const box = el.getBoundingClientRect();
    const head = document.querySelector("header")!.getBoundingClientRect();
    list.scrollTop += box.top + box.height / 2 - (head.bottom - 28);
  });
  await expect.poll(() => bubble.evaluate(el => {
    const box = el.getBoundingClientRect();
    const head = document.querySelector("header")!.getBoundingClientRect();
    const x = box.left + 16;
    const y = box.top + box.height / 2;
    return y > head.top && y < head.bottom && el.contains(document.elementFromPoint(x, y));
  })).toBe(true);
  const belowHeader = async (index: number) => {
    const bounds = (await header.boundingBox())!;
    return (await rows.nth(index).boundingBox())!.y >= bounds.y + bounds.height - 1;
  };
  await rows.nth(10).focus();
  await page.keyboard.press("ArrowUp");
  await expect(rows.nth(9)).toBeFocused();
  await expect.poll(() => belowHeader(9)).toBe(true);
  await log.evaluate(el => { el.scrollTop = 0; });
  await expect(rows.first()).toBeInViewport({ ratio: 1 });
  await expect.poll(() => belowHeader(0)).toBe(true);
  await openChatSearch(page);
  const search = page.getByRole("searchbox");
  await search.fill("回归消息 16");
  await search.press("Enter");
  await expect(rows.nth(15)).toBeInViewport({ ratio: 1 });
  await expect.poll(() => belowHeader(15)).toBe(true);
  await search.press("Escape");
  await expect(header.getByRole("button", { name: greet })).toBeVisible();
  await expect.poll(() => belowHeader(15)).toBe(true);
  expect(app.count("send_message")).toBe(0);
});

for (const [width, language] of [[360, "ja"], [390, "en"], [430, "zh"]] as const) {
  test(`Xiaoya stays centered over the transparent chat at ${width}px and in landscape`, async ({ page, app }) => {
    app.activeSession = { ...session, family_name: "家族とFamily".repeat(10) };
    app.makeMessages(6);
    await page.addInitScript(simulateDeviceLanguage, language);
    await page.setViewportSize({ width, height: 810 });
    await page.goto("/chat");
    const header = page.locator("header");
    const input = page.getByRole("textbox");
    const hello = header.locator("[data-hello]");
    await expect(hello).toBeVisible();
    await checkChatColors(page);
    expect((await input.boundingBox())!.height).toBeLessThanOrEqual(48);
    const before = await header.boundingBox();
    expect(before!.height).toBeLessThanOrEqual(124);
    expect((await hello.boundingBox())!.width).toBeGreaterThanOrEqual(84);
    expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator('[aria-haspopup="menu"].chat-compose-tool').click();
    const tools = page.getByRole("menuitem");
    await expect(tools).toHaveCount(4);
    expect(await tools.evaluateAll(items => items.every(item => {
      const box = item.getBoundingClientRect();
      return box.top === items[0].getBoundingClientRect().top && box.width >= 44 && box.height >= 44 &&
        box.left >= 0 && box.right <= innerWidth && item.scrollWidth <= item.clientWidth + 1 &&
        item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }))).toBe(true);
    await page.keyboard.press("Escape");
    await hello.click();
    expect(await header.boundingBox()).toEqual(before);
    expect(await hello.locator("[aria-live]").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(page.locator(".chat-dock > *")).toHaveCount(5);
    await expect(page.locator(".chat-dock > *").nth(2)).toHaveAttribute("href", "/schedule");
    await expect(page.locator(".chat-dock > *").nth(3)).toHaveAttribute("href", "/notes");
    await input.fill("明日の予定 tomorrow 8:00\n".repeat(6));
    for (const size of [{ width, height: 810 }, { width, height: 480 }, { width: 844, height: width }]) {
      await page.setViewportSize(size);
      await expect.poll(() => page.evaluate(() => {
        const stage = document.querySelector("header [data-hello]")!.getBoundingClientRect();
        const scroller = document.querySelector("[data-chat-scroll]")!;
        const log = scroller.getBoundingClientRect();
        const header = document.querySelector("header")!.getBoundingClientRect();
        const controls = document.querySelectorAll("header button, .native-input-bar button, textarea, .chat-dock > *");
        const family = document.querySelector(".chat-family-trigger")!.getBoundingClientRect();
        const push = document.querySelector(".chat-push-trigger")!.getBoundingClientRect();
        const dock = document.querySelector(".chat-dock")!.getBoundingClientRect();
        const pill = document.querySelector(".chat-compose-pill")!.getBoundingClientRect();
        return Math.abs(stage.x + stage.width / 2 - innerWidth / 2) < 2 &&
          family.right <= stage.left && stage.right <= push.left &&
          document.querySelectorAll("header button").length === 3 &&
          pill.bottom <= dock.top && log.bottom <= pill.top &&
          document.documentElement.scrollWidth <= innerWidth && Math.abs(log.top - header.top) < 1 &&
          log.top + parseFloat(getComputedStyle(scroller).scrollPaddingTop) >= stage.bottom &&
          log.bottom - header.bottom >= 80 &&
          Array.from(controls).every(el => {
            const r = el.getBoundingClientRect();
            return r.width >= 43 && r.height >= 43 && r.left >= 0 && r.right <= innerWidth &&
              r.top >= 0 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          });
      })).toBe(true);
    }
  });
}
