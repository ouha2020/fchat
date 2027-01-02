import type { Page } from "@playwright/test";
import { expect, otherMemberId, session, test, simulateDeviceLanguage } from "./fixtures";

async function openMembersFromChat(page: Page) {
  await page.getByRole("button", { name: /家庭菜单/ }).click();
  await page.getByRole("dialog").getByRole("link", { name: "家庭成员", exact: true }).click();
}

for (const [width, language, title, photo, admin] of [
  [360, "ja", "マイページ", "写真を追加", "管理者"],
  [390, "zh", "个人页", "上传头像", "管理员"],
  [430, "en", "My profile", "Add photo", "Admin"],
] as const) {
  test("profile keeps shortcuts in the dock and calendar summaries off the page in " + language, async ({ page, app }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.addInitScript(simulateDeviceLanguage, language);
    await page.goto("/me");
    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
    const identity = page.getByRole("region").filter({ has: page.getByRole("heading", { name: session.nickname, exact: true }) });
    await expect(identity.getByRole("button", { name: photo, exact: true })).toBeEnabled();
    await expect(identity.getByText(admin, { exact: true })).toBeVisible();
    await expect(identity).toContainText(session.family_name);
    await expect(identity).not.toContainText(/このブラウザ|身份保存在|saved in this browser/);
    await expect(page.locator("#settings-heading")).toBeVisible();
    await expect(page.locator('a[href^="/settings"], a[href="/me"]')).toHaveCount(0);
    await expect(page.locator("header a")).toHaveCount(0);
    expect(await page.locator('a[href^="/schedule"], a[href^="/album"], a[href^="/members"]').evaluateAll(
      links => links.map(link => [link.closest("nav")?.classList.contains("family-dock"), link.getAttribute("href")])
    )).toEqual([[true, "/album"], [true, "/schedule"]]);
    await expect(page.getByRole("heading", { name: /今天我负责|今日の担当|Assigned to me today/ })).toHaveCount(0);
    expect(app.count("get_personal_dashboard_for_member")).toBe(0);
    await expect(page.locator(".quick-links")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("member contact preserves the private audience, assistant and removal confirmation", async ({ page, app, request }) => {
  // Compile the destination outside the browser so dev Fast Refresh cannot reload
  // /members during the first whisper navigation. The browser session stays cold.
  expect((await request.get("/chat", { timeout: 30_000 })).ok()).toBe(true);
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto("/members");
  await expect(page.getByRole("link", { name: "和家庭助理说话" })).toHaveAttribute("href", "/chat?keeper=1");
  await page.getByRole("button", { name: "移除", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  const whisper = page.getByRole("link", { name: "悄悄话 回归家人" });
  await expect(whisper).toHaveText("悄悄话");
  await whisper.click();
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  const input = page.getByRole("textbox");
  await input.fill("合成私聊");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.messages.at(-1)?.recipient_member_id).toBe(otherMemberId);
});

test("member links address the first send after returning from chat without a second tap", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  const field = page.getByRole("textbox");
  const task = "明天 8 点提醒我带伞";

  await openMembersFromChat(page);
  await page.getByRole("link", { name: "和家庭助理说话" }).click();
  await expect(field).toHaveAccessibleName("对小芽说…");
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  await expect(page).not.toHaveURL(/keeper=/);
  expect(app.count("create_assistant_action_cards_batch")).toBe(0);
  await field.fill(task);
  await field.press("Enter");
  await expect(page.getByRole("log")).toContainText("待确认");
  await expect(field).toHaveValue("");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("confirm_assistant_action_card")).toBe(0);

  await openMembersFromChat(page);
  await page.getByRole("link", { name: "悄悄话 回归家人" }).click();
  await expect(field).toHaveAccessibleName("正在给 回归家人 发悄悄话");
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  expect(app.count("send_message")).toBe(0);
  const privateText = "@小芽 " + task;
  await field.fill(privateText);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  expect(app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: privateText });
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
});

test("clipboard rejection and missing clipboard never report success or reveal the code", async ({ context, page }) => {
  await context.grantPermissions([], { origin: "http://127.0.0.1:3101" });
  await page.goto("/settings");
  await page.getByRole("button", { name: "复制家庭代码" }).click();
  await expect(page.getByText(/复制失败/)).toBeVisible();
  await expect(page.getByText("家庭代码已复制")).toHaveCount(0);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.getByRole("button", { name: "复制邀请文案" }).click();
  await expect(page.getByText(/此浏览器不支持复制/)).toBeVisible();
  await expect(page.getByText("邀请文案已复制")).toHaveCount(0);
  await expect(page.getByText(session.family_code, { exact: false })).toHaveCount(0);
});

test("copy confirms only after a successful write and follows the device language", async ({ page }) => {
  await page.addInitScript(({ code, family }) => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: (text: string) => new Promise<void>((resolve, reject) => {
        if (text !== code && !(text.includes(family) && text.includes(code))) return reject();
        document.addEventListener("complete-test-write", () => resolve(), { once: true });
      }),
    } });
  }, { code: session.family_code, family: session.family_name });
  await page.goto("/settings");
  await page.getByRole("button", { name: "复制家庭代码" }).click();
  await expect(page.getByText("家庭代码已复制")).toHaveCount(0);
  await page.evaluate(() => document.dispatchEvent(new Event("complete-test-write")));
  await expect(page.getByText("家庭代码已复制")).toBeVisible();
  await page.evaluate(simulateDeviceLanguage, "ja-JP");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("button", { name: "招待文をコピー" })).toBeVisible();
  await page.evaluate(simulateDeviceLanguage, "en-US");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("button", { name: "Copy invitation" }).click();
  await page.evaluate(() => document.dispatchEvent(new Event("complete-test-write")));
  await expect(page.getByText("Invite message copied")).toBeVisible();
});

test("non-admin does not get copy, unmask or remove actions", async ({ page, app }) => {
  app.activeSession = { ...session, is_admin: false };
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: /退出登录/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /复制|显示家庭代码/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "管理员操作" })).toHaveCount(0);
  await expect(page.getByText(/身份保存在此浏览器中/)).toHaveCount(0);
  await page.getByRole("button", { name: /退出登录/ }).click();
  const confirmation = page.getByRole("dialog");
  await expect(confirmation).toContainText("受保护的身份无法按昵称恢复");
  await confirmation.getByRole("button", { name: "取消", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  expect(app.count("get_family_settings_for_member")).toBe(0);
  await page.goto("/members");
  await expect(page.getByRole("link", { name: /悄悄话/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "移除" })).toHaveCount(0);
});

test("an invitation lookup cannot apply settings for a different family to this profile", async ({ page, app }) => {
  const read = app.hold("get_family_settings_for_member", { data: [{
    family_id: otherMemberId, family_code: "NEWCODE", family_name: "其他家庭", join_enabled: true,
  }] });
  try {
    await page.goto("/me");
    await read.arrived;
    await expect(page.getByRole("button", { name: "上传头像", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: /显示家庭代码|复制邀请文案/ })).toHaveCount(0);
  } finally {
    read.release();
  }
  await expect(page.locator("#settings").getByRole("button", { name: "重试" })).toBeVisible();
  await expect(page.locator("#settings")).not.toContainText(/NEWCODE|其他家庭/);
  await expect(page.getByRole("button", { name: /显示家庭代码|复制邀请文案/ })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("family-chat:session")!).family_name)).toBe(session.family_name);
});

test("failed invitation lookup keeps privacy and sign-out available without exposing cached controls", async ({ page, app }) => {
  const read = "get_family_settings_for_member";
  app.hold(read, { status: 400, data: { message: "fixture-invitation-error" } }).release();
  await page.goto("/me");
  const settings = page.locator("#settings");
  const retry = settings.getByRole("button", { name: "重试" });
  await expect(retry).toBeVisible();
  await expect(settings.getByRole("button", { name: /显示家庭代码|复制邀请文案|重置家庭代码/ })).toHaveCount(0);
  await expect(settings).not.toContainText(session.family_code);
  await expect(settings.getByRole("button", { name: /退出登录/ })).toBeEnabled();
  await expect(settings.getByRole("heading", { name: /隐私/ })).toBeVisible();
  await retry.click();
  await expect(settings.getByRole("button", { name: "显示家庭代码" })).toBeEnabled();
  expect(app.count(read)).toBe(2);
  expect(app.count("validate_member")).toBe(1);
  expect(app.count("get_personal_dashboard_for_member")).toBe(0);
});

test("narrow settings keep the code masked, with a separate reveal and copy sequence", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 667 });
  await page.goto("/settings");
  const show = page.getByRole("button", { name: "显示家庭代码" });
  const code = page.getByText(session.family_code, { exact: true });
  await expect(show).toBeVisible();
  await expect(code).toHaveCount(0);
  await show.press("Enter");
  await expect(code).toBeVisible();
  expect(await code.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "隐藏家庭代码" }).press("Enter");
  await expect(code).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "复制家庭代码" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "复制邀请文案" })).toBeFocused();
});

test("family code re-masks on timeout and pagehide for administrators", async ({ page }) => {
  await page.clock.install();
  await page.goto("/settings?from=members");
  const code = page.getByText(session.family_code, { exact: true });
  const show = page.getByRole("button", { name: "显示家庭代码" });
  await show.click();
  await expect(code).toBeVisible();
  await page.clock.fastForward(30_100);
  await expect(code).toHaveCount(0);
  await show.click();
  await expect(code).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(code).toHaveCount(0);
  await expect(page.getByRole("link", { name: "返回成员页" })).toHaveAttribute("href", "/members");
  await expect(page.locator('a[href="/members"]')).toHaveCount(1);
  await expect(page.locator('a[href="/me"]')).toHaveCount(0);
});

test("member search, sort and album return keep the intended member and restore reading position", async ({ page, app }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  for (let n = 10; n < 20; n++) {
    const id = "20000000-0000-4000-8000-0000000000" + n;
    app.members.push({ ...app.members[1], id, member_id: id, nickname: "Ｆａｍｉｌｙ" + n });
  }
  await page.goto("/members?from=me");
  const query = page.getByRole("searchbox", { name: "查找家人" });
  await query.fill("family18");
  const match = page.getByRole("listitem").filter({ hasText: "Ｆａｍｉｌｙ18" });
  await expect(match).toHaveCount(1);
  const person = app.members.at(-2)!;
  await expect(match.getByRole("link", { name: /悄悄话/ })).toHaveAttribute("href", "/chat?whisper=" + person.id);
  await query.fill("unknown");
  await expect(page.getByText(/没有找到家人/)).toBeVisible();
  await query.clear();
  const sort = page.getByRole("button", { name: "按昵称排序" });
  await sort.click();
  await expect(sort).toHaveAttribute("aria-pressed", "true");
  await sort.click();
  const album = match.getByRole("link", { name: /查看相册/ });
  await album.scrollIntoViewIfNeeded();
  const previous = await page.evaluate(() => window.scrollY);
  expect(previous).toBeGreaterThan(100);
  await album.click();
  await expect(page).toHaveURL(/\/album\?/);
  expect(new URL(page.url()).searchParams.get("member")).toBe(person.id);
  await page.getByRole("link", { name: "返回成员页" }).click();
  await expect(query).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(previous, 0);
  await expect(album).toBeInViewport();
  await page.getByRole("link", { name: "返回个人页" }).click();
  await expect(page).toHaveURL(/\/me$/);
});

test("member calendars show only the chosen assignee and retain both return steps after filtering", async ({ page, app }) => {
  await page.clock.setFixedTime(new Date("2026-10-07T08:00:00Z"));
  app.items[0] = { ...app.items[0], assignee_member_id: session.member_id, assignee_nickname: session.nickname };
  const assignees: Array<string | null> = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/rpc/search_schedule_items_for_member")) {
      assignees.push(request.postDataJSON().p_assignee_member_id);
    }
  });
  // Previously saved member links still support returning to the profile.
  await page.goto("/members?from=me");
  for (const [item, other] of [app.items, [...app.items].reverse()]) {
    const firstRead = assignees.length;
    await page.getByRole("link", { name: `查看 ${item.assignee_nickname} 负责的日程` }).click();
    await expect(page.getByText(item.title, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(other.title, { exact: true })).toHaveCount(0);
    expect(assignees.length).toBeGreaterThan(firstRead);
    expect(assignees.slice(firstRead).every(id => id === item.assignee_member_id)).toBe(true);
    await page.getByRole("button", { name: "仅未完成" }).click();
    await expect(page).toHaveURL(/open=1/);
    await page.reload();
    await expect(page.getByText(item.title, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(other.title, { exact: true })).toHaveCount(0);
    expect(assignees.length).toBeGreaterThan(firstRead + 1);
    expect(assignees.slice(firstRead).every(id => id === item.assignee_member_id)).toBe(true);
    await page.getByRole("link", { name: "返回成员页" }).click();
    await expect(page.getByRole("link", { name: "返回个人页" })).toHaveAttribute("href", "/me");
  }
  await page.getByRole("link", { name: "返回个人页" }).click();
  await expect(page).toHaveURL(/\/me$/);
});

test("invitation returns through members to the original entry and rejects ambiguous parent links", async ({ page }) => {
  for (const fromProfile of [true, false]) {
    await page.goto(fromProfile ? "/members?from=me" : "/chat");
    if (!fromProfile) await openMembersFromChat(page);
    await page.getByRole("link", { name: "邀请家人" }).click();
    await expect(page).toHaveURL(/\/me\?from=members.*#settings$/);
    await expect(page.locator("#settings-heading")).toBeFocused();
    await expect(page.locator("#settings > section").first()).toBeInViewport();
    await expect(page.getByRole("button", { name: "复制家庭代码" })).toBeInViewport();
    await page.getByRole("link", { name: "返回成员页" }).click();
    await expect(page.getByRole("heading", { name: "家庭成员", level: 1, exact: true })).toBeVisible();
    const back = page.getByRole("link", { name: fromProfile ? "返回个人页" : "返回聊天", exact: true });
    await expect(back).toHaveAttribute("href", fromProfile ? "/me" : "/chat");
    await back.click();
    await expect(page).toHaveURL(fromProfile ? /\/me$/ : /\/chat$/);
  }
  for (const suffix of ["membersFrom=me&membersFrom=me", "membersFrom=%2Fadmin"]) {
    await page.goto("/settings?from=members&" + suffix);
    await expect(page.getByRole("link", { name: "返回成员页" })).toHaveAttribute("href", "/members");
  }
});

test("legacy wallpaper cannot sign a hidden whisper and reset only affects the active member", async ({ page, app }) => {
  const shared = "family-chat:background:" + session.family_id;
  const own = shared + ":" + session.member_id;
  const other = shared + ":" + otherMemberId;
  app.makeMessages(2);
  const image = app.messages[1];
  const mediaRef = "storage://chat-images/family/" + session.family_id + "/background.png";
  Object.assign(image, { message_type: "image", image_url: mediaRef, content: null,
    recipient_member_id: "20000000-0000-4000-8000-000000000099" });
  const preference = JSON.stringify({ mediaRef, messageId: image.id });
  await page.addInitScript(({ shared, other, preference }) => {
    localStorage.setItem(shared, preference);
    localStorage.setItem(other, preference);
  }, { shared, other, preference });
  const visibility = page.waitForResponse(r => r.url().endsWith("/get_message_for_member") && r.request().method() === "POST");
  await page.goto("/chat");
  await visibility;
  await expect(page.getByRole("log").locator("[data-message-id]")).toHaveCount(1);
  await expect(page.locator("[data-chat-scroll]")).not.toHaveAttribute("style", /background-image:/);
  expect(app.count("/api/media/sign")).toBe(0);
  await page.goto("/settings#chat-background");
  const reset = page.getByRole("button", { name: "恢复默认背景" });
  await expect(reset).toBeFocused();
  await expect(reset).toBeInViewport();
  await reset.click();
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), own)).toBeNull();
  await reset.click();
  await page.getByRole("dialog").getByRole("button", { name: "确认" }).click();
  await expect(reset).toHaveCount(0);
  expect(await page.evaluate(keys => keys.map(k => localStorage.getItem(k)), [own, shared, other]))
    .toEqual(["default", preference, preference]);
});

test("system health drops stale clipboard success, clears secret on pagehide and never queries production", async ({ page }) => {
  let reads = 0;
  await page.route("http://127.0.0.1:3101/api/admin/system-health", async route => {
    reads++;
    await route.fulfill({ json: { checkedAt: "2026-10-05T10:00:00Z", groups: [],
      summary: { passed: 1, failed: 0, warnings: 0, info: 0 } } });
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: {
    writeText: (value: string) => new Promise<void>(resolve => {
      if (value.includes("synthetic-key")) throw new Error("key in clipboard");
      document.addEventListener("resolve-write", () => resolve(), { once: true });
    }),
  } }));
  const secret = page.getByPlaceholder("SYSTEM_HEALTH_SECRET");
  const run = page.getByRole("button", { name: "重新检查" });
  const copy = page.getByRole("button", { name: "复制诊断报告" });
  let resume!: () => void;
  const scripts = new Promise<void>(resolve => { resume = resolve; });
  await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, async route => {
    await scripts;
    await route.fallback();
  });
  try {
    await page.goto("/admin/system-health", { waitUntil: "commit" });
    await expect(secret).toBeDisabled();
    await expect(run).toBeDisabled();
    expect(reads).toBe(0);
  } finally {
    resume();
  }
  await expect(run).toBeEnabled();
  await run.click();
  await expect(secret).toBeFocused();
  expect(reads).toBe(0);
  await secret.fill("synthetic-key");
  await run.click();
  await expect(copy).toBeEnabled();
  await copy.click();
  await secret.fill("synthetic-replacement");
  await page.evaluate(() => document.dispatchEvent(new Event("resolve-write")));
  await expect(copy).toBeDisabled();
  await expect(page.getByText("已复制", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(secret).toHaveValue("");
  expect(reads).toBe(1);
});

test("album uses the chat tab instead of a back arrow and returns focus after the last photo is removed", async ({ page, app }) => {
  app.album = [{
    id: "60000000-0000-4000-8000-000000000009",
    image_ref: "storage://chat-images/family/" + session.family_id + "/photo9.png",
    owner_member_id: session.member_id, source_message_id: null, created_at: "2026-10-05T10:00:00Z",
  }];
  await page.goto("/chat");
  await page.locator('.chat-dock a[href="/album"]').click();
  const header = page.locator("header");
  const back = page.locator('.family-dock a[href="/chat"]');
  await expect(back).toHaveAttribute("href", "/chat");
  await expect(header.getByRole("link")).toHaveCount(0);
  await expect(back.locator("svg")).toBeVisible();
  await expect(back).toHaveText("");
  await expect(header).toHaveText("我的相册");
  await expect(header.locator('img, div[aria-hidden="true"]')).toHaveCount(0);
  const title = header.getByRole("heading", { name: "我的相册" });
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 720 });
    const tab = (await back.boundingBox())!;
    const heading = (await title.boundingBox())!;
    expect(tab.width).toBeGreaterThanOrEqual(44);
    expect(tab.height).toBeGreaterThanOrEqual(44);
    expect(tab.y).toBeGreaterThan(heading.y + heading.height);
    expect(tab.y + tab.height).toBeLessThanOrEqual(720);
    expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  const thumb = page.getByRole("button", { name: /^第 1 张照片/ });
  await thumb.click();
  const panel = page.getByRole("dialog", { name: /^第 / });
  const close = panel.getByRole("button", { name: "返回相册" }).filter({ has: page.locator("svg") });
  await expect(close).toBeFocused();
  await close.click();
  await expect(thumb).toBeFocused();
  await thumb.press("Enter");
  await panel.getByRole("button", { name: "移出相册" }).click();
  await page.getByRole("dialog", { name: "移出相册" }).getByRole("button", { name: "确认", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(page).toHaveURL(/\/chat$/);
});

test("album recovers from a read failure, navigates by keyboard and only removes an owned photo after confirmation", async ({ page, app }) => {
  app.album = [1, 2, 3].map(n => ({
    id: "60000000-0000-4000-8000-00000000000" + n,
    image_ref: "storage://chat-images/family/" + session.family_id + "/photo" + n + ".png",
    owner_member_id: n === 3 ? otherMemberId : session.member_id,
    source_message_id: null, created_at: "2026-10-05T10:00:00Z",
  }));
  await page.setViewportSize({ width: 360, height: 568 });
  app.hold("list_album_items", { status: 503, data: { message: "fixture-unavailable" } }).release();
  await page.goto("/album?from=me");
  await page.getByRole("button", { name: "重试", exact: true }).click();
  const thumb = page.getByRole("button", { name: /^第 1 张照片/ });
  await thumb.press("Enter");
  const panel = page.getByRole("dialog", { name: /^第 / });
  await expect(panel.locator("img")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(panel).toContainText("2 / 2");
  const remove = panel.getByRole("button", { name: "移出相册" });
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "移出相册" });
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(panel).toContainText("2 / 2");
  expect(app.count("remove_album_item")).toBe(0);
  await remove.click();
  await confirm.getByRole("button", { name: "确认", exact: true }).click();
  await expect(panel).toContainText("1 / 1");
  expect(app.count("remove_album_item")).toBe(1);
  await expect.poll(() => panel.evaluate(el => el.contains(document.activeElement)), { timeout: 2000 }).toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(thumb).toBeFocused();
  await expect(page.getByRole("link", { name: "返回个人页" })).toHaveAttribute("href", "/me");
  await page.goto("/album?from=members&member=" + otherMemberId);
  await thumb.click();
  await expect(page.locator('header img, header div[aria-hidden="true"]')).toHaveCount(0);
  await expect(panel.locator("img")).toBeVisible();
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole("link", { name: "返回成员页" })).toHaveAttribute("href", "/members");
});

test("legacy profile calendar links still open a filtered week and return to the profile", async ({ page, app }) => {
  await page.goto("/schedule?view=week&assignee=" + session.member_id + "&from=me");
  await expect(page.getByRole("button", { name: "我负责", exact: true })).toHaveAttribute("aria-pressed", "true");
  const query = new URL(page.url()).searchParams;
  expect(query.get("view")).toBe("week");
  expect(query.get("assignee")).toBe(session.member_id);
  await expect.poll(() => app.count("search_schedule_items_for_member")).toBeGreaterThan(0);
  await page.getByRole("link", { name: "返回个人页" }).click();
  await expect(page).toHaveURL(/\/me$/);
});

test("album switches between timeline and calendar life views, links day cards and fits 360/390/430px in zh/ja/en", async ({ page, app }) => {
  app.album = [
    { id: "60000000-0000-4000-8000-000000000101", image_ref: "storage://chat-images/family/" + session.family_id + "/d18a.png", owner_member_id: session.member_id, source_message_id: null, created_at: "2026-12-18T12:00:00Z" },
    { id: "60000000-0000-4000-8000-000000000102", image_ref: "storage://chat-images/family/" + session.family_id + "/d18b.png", owner_member_id: session.member_id, source_message_id: null, created_at: "2026-12-18T10:00:00Z" },
    { id: "60000000-0000-4000-8000-000000000103", image_ref: "storage://chat-images/family/" + session.family_id + "/d04.png", owner_member_id: session.member_id, source_message_id: null, created_at: "2026-12-04T12:00:00Z" },
    { id: "60000000-0000-4000-8000-000000000104", image_ref: "storage://chat-images/family/" + session.family_id + "/n21.png", owner_member_id: session.member_id, source_message_id: null, created_at: "2026-11-21T12:00:00Z" },
  ];
  app.hold("list_note_board", { data: { topic: "", inbox: [], shares: {}, notes: [{
    id: app.album[0].id, author_id: session.member_id, title: "照片整理", body: "周末", kind: "text",
    audience: [], revision: 1, color: 0, items: [], weekdays: [], updated_at: "2026-12-18T12:00:00Z",
  }] } }).release();
  await page.goto("/notes");
  const noteTab = page.locator('.nt-tabs button[aria-pressed="true"]').first();
  await expect(noteTab).toBeVisible();
  const colors = await noteTab.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(colors[0]).toBe("rgb(181, 222, 117)");
  await page.goto("/album");
  const selectedTab = page.locator('.view-switch button[aria-pressed="true"]');
  await expect(selectedTab).toHaveCSS("background-color", colors[0]);
  await expect(selectedTab).toHaveCSS("color", colors[1]);
  await expect(page.getByRole("button", { name: "时光相册", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "2026年12月" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "2026年11月" })).toBeVisible();
  await expect(page.getByRole("button", { name: "在日历生活中查看 2026年12月" })).toContainText("记录 2 天 · 3 张");

  await page.getByRole("button", { name: "在日历生活中查看 2026年12月" }).click();
  await expect(page.getByRole("button", { name: "日历生活", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(selectedTab).toHaveCSS("background-color", colors[0]);
  await expect(selectedTab).toHaveCSS("color", colors[1]);
  await expect(page.getByText("本月记录 2 天 · 3 张照片", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /12月18日/ })).toBeVisible();
  await expect(page.getByText("当日 2 张", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /2026\/12\/04，1 张照片/ }).click();
  await expect(page.getByRole("heading", { name: /12月4日/ })).toBeVisible();
  await expect(page.getByText("当日 1 张", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "上个月", exact: true }).click();
  await expect(page.getByRole("heading", { name: "2026年11月" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /11月21日/ })).toBeVisible();

  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    const calBtnBox = (await page.getByRole("button", { name: "日历生活", exact: true }).boundingBox())!;
    expect(calBtnBox.height).toBeGreaterThanOrEqual(44);
    const prevBox = (await page.getByRole("button", { name: "上个月", exact: true }).boundingBox())!;
    expect(prevBox.height).toBeGreaterThanOrEqual(44);
    const novSection = page.locator('section[aria-label="2026年11月"]');
    const selBox = (await novSection.locator('button[aria-pressed="true"]').boundingBox())!;
    const day20Box = (await novSection.getByText("20", { exact: true }).boundingBox())!;
    const day22Box = (await novSection.getByText("22", { exact: true }).boundingBox())!;
    expect(day20Box.x + day20Box.width).toBeLessThanOrEqual(selBox.x + 0.5);
    // Nov 21 is Saturday. Sunday the 22nd starts a new row in both month grids.
    const sat = (await novSection.getByText("周六", { exact: true }).boundingBox())!;
    const sun = (await novSection.getByText("周日", { exact: true }).boundingBox())!;
    expect(Math.abs(selBox.x + selBox.width / 2 - sat.x - sat.width / 2)).toBeLessThan(1);
    expect(Math.abs(day22Box.x + day22Box.width / 2 - sun.x - sun.width / 2)).toBeLessThan(1);
    expect(selBox.y + selBox.height).toBeLessThanOrEqual(day22Box.y);
  }

  await page.getByRole("button", { name: /^第 4 张照片/ }).click();
  const dialog = page.getByRole("dialog", { name: /^第 4 张照片/ });
  await expect(dialog).toContainText("11月21日 · 4 / 4");
  await expect(dialog).toContainText("左右滑动切换照片 · 点击图片返回相册");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  for (const [lang, timelineLabel, calendarLabel] of [
    ["ja", "タイムライン", "カレンダー"],
    ["en", "Timeline", "Calendar"],
  ] as const) {
    await page.evaluate(simulateDeviceLanguage, lang);
    await page.setViewportSize({ width: 360, height: 844 });
    await page.getByRole("button", { name: calendarLabel, exact: true }).click();
    await expect(page.locator(".app-page > header")).toHaveText(lang === "ja" ? "マイアルバム" : "My album");
    await expect(page.getByRole("button", { name: timelineLabel, exact: true })).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  }
});

test("album warm empty state shows sprout frame card and links back to chat", async ({ page, app }) => {
  app.album = [];
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/album");
  await expect(page.getByRole("heading", { name: "相册里还没有照片" })).toBeVisible();
  await expect(page.locator(".app-page section p")).toHaveText("在聊天里长按图片，选择“添加到相册”。");
  await expect(page.locator('.family-dock a[href="/chat"]')).toHaveAttribute("href", "/chat");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await page.goto("/album?from=members&member=" + otherMemberId);
  await expect(page.getByRole("heading", { name: "相册里还没有照片" })).toBeVisible();
  await expect(page.locator(".app-page section p")).toHaveCount(0);
});

test("image preview keeps minimal top bar and single-row bottom action dock across 360/390/430px", async ({ page, app }) => {
  app.makeMessages(2);
  Object.assign(app.messages[1], {
    message_type: "image",
    content: null,
    created_at: "2026-12-18T12:00:00Z",
    image_url: `storage://chat-images/${session.family_id}/fixture.png`,
  });
  await page.goto(`/image-preview?mid=${encodeURIComponent(app.messages[1].id)}`);
  const preview = page.locator("main img");
  await expect(preview).toBeVisible();
  await expect(page.getByText("12月18日", { exact: true })).toBeVisible();
  const backBtn = page.getByRole("button", { name: "返回", exact: true });
  const bgBtn = page.getByRole("button", { name: "设为背景", exact: true });
  const origLink = page.getByRole("link", { name: "查看原图", exact: true });

  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    const backBox = (await backBtn.boundingBox())!;
    const bgBox = (await bgBtn.boundingBox())!;
    const origBox = (await origLink.boundingBox())!;
    expect(backBox.width).toBeGreaterThanOrEqual(44);
    expect(backBox.height).toBeGreaterThanOrEqual(44);
    expect(bgBox.height).toBeGreaterThanOrEqual(44);
    expect(origBox.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(bgBox.y - origBox.y)).toBeLessThan(2);
    expect(bgBox.x + bgBox.width).toBeLessThan(origBox.x);
  }

  await bgBtn.click();
  await page.getByRole("dialog", { name: "设为背景" }).getByRole("button", { name: "确认", exact: true }).click();
  await expect(page.locator("main").getByRole("status")).toContainText("已设置为聊天背景");
});

test("paused joining disables both invitation copies and keeps the code masked", async ({ page, app }) => {
  app.hold("get_family_settings_for_member", { data: [{
    family_id: session.family_id, family_name: session.family_name, family_code: session.family_code, join_enabled: false,
  }] }).release();
  await page.goto("/me");
  await expect(page.getByText(/已暂停加入家庭/)).toBeVisible();
  await expect(page.getByRole("button", { name: "复制家庭代码" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "复制邀请文案" })).toBeDisabled();
  await expect(page.getByText(session.family_code, { exact: true })).toHaveCount(0);
});

test("a manual album refresh preserves navigation and the selected date, but clears photos on expiry", async ({ page, app }) => {
  app.album = [{
    id: "60000000-0000-4000-8000-000000000009",
    image_ref: "storage://chat-images/family/" + session.family_id + "/photo9.png",
    owner_member_id: session.member_id, source_message_id: null, created_at: "2027-01-02T10:00:00Z",
  }];
  await page.goto("/album");
  const calendar = page.getByRole("button", { name: "日历生活", exact: true });
  await calendar.click();
  const saturday = page.getByRole("button", { name: /2027\/01\/02，1 张照片/ });
  await expect(saturday).toHaveAttribute("aria-pressed", "true");
  expect(await saturday.evaluate(el => Array.from(el.parentElement!.children).indexOf(el) % 7)).toBe(6);
  const refresh = async () => {
    await page.locator(".chat-family-trigger").click();
    await page.getByRole("dialog").getByRole("button", { name: "刷新", exact: true }).click();
  };
  const pending = app.hold("list_album_items");
  try {
    await refresh();
    await pending.arrived;
    await expect(page.locator(".chat-refresh-status")).toHaveText("刷新中…");
    await expect(page.locator(".family-dock")).toBeVisible();
    await expect(page.locator(".app-loading-screen")).toHaveCount(0);
    await expect(saturday).toBeVisible();
  } finally {
    pending.release();
  }
  await expect(page.locator(".chat-refresh-status")).toHaveText("刷新成功");
  await expect(calendar).toHaveAttribute("aria-pressed", "true");
  await expect(saturday).toHaveAttribute("aria-pressed", "true");
  app.hold("validate_member", { data: [] }).release();
  await refresh();
  await expect(page).toHaveURL("/");
  await expect(saturday).toHaveCount(0);
  await expect(page.locator("[data-album-grid], .family-dock")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("family-chat:session") === null)).toBe(true);
  expect(app.count("list_album_items")).toBe(2);
});

test("opening a photo during refresh keeps the same photo when a newer one arrives", async ({ page, app }) => {
  const original = {
    id: "60000000-0000-4000-8000-000000000011",
    image_ref: "storage://chat-images/family/" + session.family_id + "/photo11.png",
    owner_member_id: session.member_id, source_message_id: null, created_at: "2026-12-18T10:00:00Z",
  };
  app.album = [original];
  await page.goto("/album");
  const thumb = page.getByRole("button", { name: /^第 1 张照片/ });
  await expect(thumb).toBeVisible();
  const newer = {
    ...original, id: "60000000-0000-4000-8000-000000000012",
    image_ref: "storage://chat-images/family/" + session.family_id + "/photo12.png",
    created_at: "2026-12-19T10:00:00Z",
  };
  const pending = app.hold("list_album_items", { data: [newer, original] });
  const viewer = page.getByRole("dialog", { name: /^第 / });
  try {
    await page.locator(".chat-family-trigger").click();
    await page.getByRole("dialog").getByRole("button", { name: "刷新", exact: true }).click();
    await pending.arrived;
    await thumb.click();
    await expect(viewer).toContainText("12月18日 · 1 / 1");
  } finally {
    pending.release();
  }
  await expect(viewer).toContainText("12月18日 · 2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toContainText("12月19日 · 1 / 2");
});
