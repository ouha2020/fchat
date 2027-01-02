import { test, expect, itemA, openChatSearch, otherMemberId, session, simulateDeviceLanguage } from "./fixtures";

test("destructive actions identify the operation, meet AA and keep cancel safe", async ({ page, app }) => {
  for (const [route, action] of [
    ["/members", "移除"],
    ["/schedule?view=day&date=2026-10-05", "删除"],
    [`/schedule?view=day&date=2026-10-05&item=${itemA}`, "删除"],
  ]) {
    await page.goto(route);
    const scope = route.includes("item=") ? page.getByRole("dialog") : page;
    const trigger = scope.getByRole("button", { name: action, exact: true }).first();
    await trigger.click();
    const confirm = page.getByRole("dialog", { name: action, exact: true })
      .getByRole("button", { name: action, exact: true });
    await expect(confirm).toBeEnabled();
    await expect.poll(() => confirm.evaluate((el) => {
      function luminance(color: string) {
        const [r, g, b] = (color.match(/\d+/g) ?? []).map((n) => Number(n) / 255)
          .map((n) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const style = getComputedStyle(el);
      const [low, high] = [style.color, style.backgroundColor].map(luminance).sort((a, b) => a - b);
      return (high + 0.05) / (low + 0.05);
    })).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  expect(app.count("delete_schedule_item")).toBe(0);
  await expect(page).not.toHaveURL(/login/);
});

test("bottom portrait opens one profile and legacy settings links focus its settings", async ({ page }) => {
  await page.goto("/chat");
  await page.locator('.chat-dock a[href="/me"]').click();
  await expect(page.getByRole("heading", { name: "个人页", level: 1 })).toBeVisible();
  await expect(page.locator("#settings-heading")).toBeVisible();
  const header = page.locator("header");
  await expect(header.getByRole("link")).toHaveCount(0);
  await expect(page.locator('.family-dock a[href="/chat"]')).toHaveAttribute("href", "/chat");
  for (const suffix of ["?from=me", "?from=other&from=me", "?from=%2Fadmin", ""]) {
    await page.goto("/settings" + suffix);
    await expect(page).toHaveURL(/\/me#settings$/);
    await expect(page.locator("#settings-heading")).toBeFocused();
    await expect(page.locator("#settings > section").first()).toBeInViewport();
    await expect(page.locator('.family-dock a[href="/chat"]')).toHaveAttribute("href", "/chat");
    await expect(header.getByRole("link")).toHaveCount(0);
    await expect(page.locator('a[href="/me"], a[href^="/settings"], a[href="/members"]')).toHaveCount(0);
  }
  await page.locator('.family-dock a[href="/chat"]').click();
  await expect(page).toHaveURL(/\/chat$/);
});

for (const [locale, lang, title, admin, members, join] of [
  ["ja-JP", "ja", "家族設定", "管理者操作", "家族メンバー", "家族コードで参加"],
  ["en-GB", "en", "Family settings", "Admin actions", "Family members", "Join with a code"],
  ["zh-HK", "zh-CN", "家庭设置", "管理员操作", "家庭成员", "用家庭代码加入"],
]) {
  test.describe("device language " + locale, () => {
    test.use({ locale });
    test("follows the device through settings, members and guest entry", async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 844 });
      await page.goto("/login");
      await expect(page.getByRole("combobox")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await page.goto("/settings?from=me");
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
      const actions = page.getByRole("region", { name: admin, exact: true });
      await expect(actions.getByRole("heading", { name: admin, exact: true, level: 3 })).toBeVisible();
      await expect(page.locator("#settings > #admin-actions + #privacy-and-safety")).toBeVisible();
      await expect(page.getByRole("heading", { name: admin, exact: true })).toHaveCount(1);
      await expect(page.locator("#privacy-and-safety")).not.toContainText(/跟随系统|端末に合わせる|Device language|日本語|中文|English/);
      await expect(page.locator("#settings")).not.toContainText(/通知の配信状況|通知診断|メッセージと予定の通知/);
      await page.goto("/chat");
      await page.locator(".chat-family-trigger").click();
      await page.getByRole("dialog").getByRole("link", { name: members, exact: true }).click();
      await expect(page.getByRole("heading", { name: members, exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await page.evaluate(() => localStorage.removeItem("family-chat:session"));
      await page.goto("/join");
      await expect(page.getByRole("button", { name: join, exact: true })).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
    });
  });
}

test("assistant cancellation never creates a schedule and a whisper stays ordinary text", async ({ page, app }) => {
  app.makeMessages(1);
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  const text = "@家庭助理 明天下午3点提醒开会";
  await input.fill(text);
  await input.press("Enter");
  const card = page.locator("[data-message-id]").filter({ hasText: "开会" });
  await expect(card).toContainText("待确认");
  await card.getByRole("button", { name: "取消", exact: true }).click();
  await expect(card).toContainText("已取消");
  expect(app.count("cancel_assistant_action_card")).toBe(1);
  await page.goto(`/chat?whisper=${otherMemberId}`);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: text });
  expect(app.count("create_assistant_action_cards_batch")).toBe(1);
  expect(app.count("confirm_assistant_action_card")).toBe(0);
});

test("profile retry and keyboard navigation leave settings usable", async ({ page, app }) => {
  app.hold("list_family_members_for_member", { status: 400, data: { message: "fixture-profile-error" } }).release();
  await page.goto("/me");
  const retry = page.getByRole("alert").getByRole("button", { name: "重试" });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("button", { name: "复制家庭代码" })).toBeVisible();
  await retry.click();
  await expect(page.getByRole("button", { name: "上传头像", exact: true })).toBeEnabled();
  expect(app.count("get_personal_dashboard_for_member")).toBe(0);
  await page.getByRole("button", { name: "显示家庭代码" }).press("Enter");
  await expect(page.getByRole("button", { name: "隐藏家庭代码" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "复制家庭代码" })).toBeFocused();
  expect(app.count("validate_member")).toBe(1);
  expect(app.count("get_family_settings_for_member")).toBe(1);
});

test("online recovery restores missed messages exactly once and keeps a private draft", async ({ page, app, context }) => {
  app.makeMessages(5);
  await page.goto(`/chat?whisper=${otherMemberId}`);
  const rows = page.locator("[data-message-id]");
  await expect(rows).toHaveCount(5);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  const input = page.getByRole("textbox");
  await input.fill("尚未提交");
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  app.makeMessages(6);
  await context.setOffline(false);
  await expect(rows).toHaveCount(6);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(`[data-message-id="${app.messages[5].id}"]`)).toHaveCount(1);
  await expect(input).toHaveValue("尚未提交");
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  expect(app.count("send_message")).toBe(0);
});

for (const [width, language] of [[360, "ja"], [390, "en"], [430, "zh"]] as const) {
  test(`mobile chat controls stay reachable at ${width}px in ${language} and in landscape`, async ({ page, app }) => {
    app.activeSession = { ...session, family_name: "家族とFamily".repeat(8) };
    app.members[1].nickname = "家族の長い名前Family".repeat(4);
    app.makeMessages(8);
    app.messages[7].content = "あLongText".repeat(120);
    await page.addInitScript(simulateDeviceLanguage, language);
    await page.setViewportSize({ width, height: 780 });
    await page.goto("/chat?whisper=" + otherMemberId);
    const composer = page.locator(".native-input-bar");
    const draft = composer.getByRole("textbox");
    await expect(draft).toBeEditable();
    await expect(page.locator("html")).toHaveAttribute("lang", language === "zh" ? "zh-CN" : language);
    await expect(page.getByRole("log").locator("[data-message-id]")).toHaveCount(8);
    const target = page.locator("[data-message-id]").nth(5);
    await target.press("Shift+F10");
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem").first()).toBeVisible();
    await expect.poll(() => menu.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
        document.documentElement.scrollWidth <= innerWidth && style.backgroundColor === "rgb(255, 255, 255)" &&
        [...el.querySelectorAll("button")].every(button => button.scrollWidth <= button.clientWidth + 1);
    })).toBe(true);
    await page.keyboard.press("Escape");
    await expect(target).toBeFocused();
    await draft.fill("家庭草稿とEnglish\n".repeat(9));
    const controls = page.locator("header button, .chat-dock > *, .native-input-bar button, .native-input-bar textarea");
    for (const size of [{ width, height: 780 }, { width, height: 490 }, { width: 844, height: width }]) {
      await page.setViewportSize(size);
      await expect.poll(() => controls.evaluateAll((nodes) => nodes.flatMap(el => {
        const rect = el.getBoundingClientRect();
        const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 &&
          rect.bottom <= innerHeight + 1 && rect.width >= 43 && rect.height >= 43 && el.contains(center)
          ? [] : [el.getAttribute("aria-label") || el.textContent, rect.toJSON()];
      }))).toEqual([]);
      for (const element of [page.locator("html"), page.locator("header"), page.locator("[data-chat-scroll]"), composer]) {
        expect(await element.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
    }
    await openChatSearch(page, language);
    const search = page.getByRole("search");
    await expect(search.getByRole("searchbox")).toBeInViewport({ ratio: 1 });
    expect(await search.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(draft).toBeInViewport({ ratio: 1 });
    const closeSearch = { zh: "收起搜索", en: "Close search", ja: "検索を閉じる" }[language];
    await search.getByRole("button", { name: closeSearch, exact: true }).click();
    await expect(page.locator(".chat-family-trigger")).toBeFocused();
    await expect(draft).toHaveValue("家庭草稿とEnglish\n".repeat(9));
    expect(app.count("send_message")).toBe(0);
  });
}
