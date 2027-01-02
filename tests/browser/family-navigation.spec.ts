import { expect, openPageSearch, otherMemberId, simulateDeviceLanguage, test } from "./fixtures";

const tabs = ["/chat", "/album", "/schedule", "/notes", "/me"];
for (const [width, language] of [[360, "ja"], [390, "zh"], [430, "en"]] as const) {
  test(`family tabs share navigation and only chat shows the mascot at ${width}px`, async ({ page, request, app }) => {
    await page.addInitScript(simulateDeviceLanguage, language);
    await page.setViewportSize({ width, height: 780 });
    for (const path of tabs) await request.get(path);
    await page.goto("/chat");
    const dock = page.locator(".chat-dock");
    const bell = page.locator(".chat-notice-trigger, .chat-push-trigger");
    await expect(bell).toBeVisible();
    const chatBell = await bell.boundingBox();
    for (const [index, path] of tabs.entries()) {
      if (index) await dock.locator('a[href="' + path + '"]').click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(path);
      await expect(dock.locator("button[aria-current=page]")).toHaveCount(1);
      await expect(dock.locator(":scope > *").nth(index)).toHaveAttribute("aria-current", "page");
      await expect(page.locator("header [data-page-back], header a")).toHaveCount(0);
      const chat = path === "/chat";
      await expect(page.locator(".chat-topbar > button")).toHaveCount(chat ? 3 : 2);
      await expect(page.locator(".chat-topbar [data-hello]")).toHaveCount(chat ? 1 : 0);
      await expect(dock.locator('[aria-current] svg')).toHaveAttribute("fill", "currentColor");
      await expect(dock.locator('a svg[fill="none"]')).toHaveCount(4);
      await expect(dock.locator("[aria-current]")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const controls = page.locator(".chat-topbar > button, .chat-dock > *, .app-page > header button");
      const total = chat ? 8 : 7;
      for (const height of [780, 480]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => bell.evaluate(button => {
          const box = button.getBoundingClientRect();
          const label = button.querySelector("span")!.getBoundingClientRect();
          return { width: box.width, height: box.height, fits: label.left >= box.left &&
            label.right <= box.right && label.bottom <= box.bottom };
        })).toEqual({ width: chatBell!.width, height: chatBell!.height, fits: true });
        if (!chat) {
          await expect(page.locator(".family-header")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
          await expect(page.locator(".app-page > header")).toHaveCSS("margin-bottom", "12px");
          await expect.poll(() => page.locator(".app-page > header").evaluate(header => {
            const box = header.getBoundingClientRect();
            const menu = document.querySelector(".chat-family-trigger")!.getBoundingClientRect();
            const bell = document.querySelector(".chat-topbar > button:last-of-type")!.getBoundingClientRect();
            return Math.abs(menu.top - box.top) < 2 && box.left >= menu.right &&
              box.right <= bell.left && header.scrollWidth <= header.clientWidth + 1;
          })).toBe(true);
        }
        await expect.poll(() => controls.evaluateAll((nodes, expected) => nodes.length === expected &&
          document.documentElement.scrollWidth <= innerWidth && nodes.every(el => {
            const b = el.getBoundingClientRect();
            return b.width >= 44 && b.height >= 44 && b.x >= 0 && b.right <= innerWidth + 1 &&
              b.y >= 0 && b.bottom <= innerHeight + 1 &&
              el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
          }), total)).toBe(true);
        if (process.env.NAV_SHOTS) {
          await page.screenshot({ path: "/tmp/compact-" + language + "-" + path.slice(1) + "-" + height + ".png" });
        }
      }
      await page.setViewportSize({ width, height: 780 });
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(dock).toBeInViewport({ ratio: 1 });
    await dock.getByRole("button").click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await dock.locator('a[href="/chat"]').click();
    await expect(page.getByRole("log")).toBeVisible();
    expect(app.count("send_message")).toBe(0);
  });
}

test("a tab bell opens in place, excludes whispers and jumps to the selected public message", async ({ page, app }) => {
  app.makeMessages(2);
  app.messages[1].recipient_member_id = otherMemberId;
  app.notices = app.messages.map((message, i) => ({
    id: "50000000-0000-4000-8000-00000000000" + i, messageId: message.id,
  }));
  await page.goto("/album");
  const bell = page.locator(".chat-notice-trigger");
  await expect(bell.locator(".chat-notice-count")).toHaveText("1");
  expect(app.count("get_important_notification_read_state")).toBe(0);
  await bell.click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(page).toHaveURL(/\/album$/);
  await expect(panel).not.toContainText("回归消息 2");
  await expect(page.locator(".family-dock")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  await expect(page.locator(".family-dock")).toBeVisible();
  await bell.click();
  await panel.getByRole("button", { name: /回归消息 1/ }).click();
  await expect(page.locator('[data-message-id="' + app.messages[0].id + '"]')).toBeInViewport();
  await expect(page).toHaveURL(/\/chat/);
});

test("only searchable tabs offer a local search, with no unexpected navigation or send", async ({ page, app }) => {
  for (const path of ["/me", "/album"]) {
    await page.goto(path);
    await page.locator(".chat-family-trigger").click();
    const menu = page.getByRole("dialog");
    await expect(menu.getByRole("link", { name: "家庭成员" })).toHaveAttribute("href", path === "/me" ? "/members?from=me" : "/members?from=album");
    await expect(menu.getByRole("button", { name: /搜索|查找聊天/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  for (const path of ["/schedule", "/notes", "/chat"]) {
    await page.goto(path);
    await expect(page.locator("header").getByRole("button", { name: /搜索/ })).toHaveCount(0);
    await openPageSearch(page);
    expect(new URL(page.url()).pathname).toBe(path);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("searchbox")).toHaveCount(0);
    await expect(page.locator(".chat-family-trigger")).toBeFocused();
  }
  await page.locator("[data-hello]").click();
  await expect(page.getByRole("button", { name: "退出家庭助理" })).toBeVisible();
  expect(app.count("send_message")).toBe(0);
});

test("notes search keeps its value when the keyboard hides and restores navigation", async ({ page }) => {
  await page.goto("/notes");
  await openPageSearch(page);
  const field = page.getByRole("searchbox");
  await field.fill("旅行");
  const resize = (height: number | null) => page.evaluate(value => {
    const viewport = visualViewport!;
    if (value === null) Reflect.deleteProperty(viewport, "height");
    else Object.defineProperty(viewport, "height", { configurable: true, value });
    viewport.dispatchEvent(new Event("resize"));
  }, height);
  await resize(380);
  await expect(page.locator(".family-dock")).toBeHidden();
  await expect(field).toBeFocused();
  await resize(null);
  await expect(page.locator(".family-dock")).toBeVisible();
  await expect(field).toHaveValue("旅行");
});

for (const source of ["album", "schedule", "notes"]) {
  test("members opened from " + source + " return to that tab after an invitation", async ({ page, request }) => {
    await request.get("/members");
    await request.get("/me");
    await page.goto("/" + source);
    await page.locator(".chat-family-trigger").click();
    const link = page.getByRole("dialog").getByRole("link", { name: "家庭成员" });
    await expect(link).toHaveAttribute("href", "/members?from=" + source);
    await link.click();
    await page.getByRole("link", { name: "邀请家人" }).click();
    await expect(page.locator("#settings-heading")).toBeFocused();
    const back = page.locator("[data-page-back]");
    await expect(back).toHaveAttribute("href", "/members?from=" + source);
    await back.click();
    await expect(page.getByRole("heading", { level: 1, name: "家庭成员" })).toBeVisible();
    await expect(back).toHaveAttribute("href", "/" + source);
    await back.click();
    await expect.poll(() => new URL(page.url()).pathname).toBe("/" + source);
    await expect(page.locator(".family-dock > *").nth(tabs.indexOf("/" + source))).toHaveAttribute("aria-current", "page");
  });
}

test("a failed tab notification read hides previews and reopening checks permission again", async ({ page, app }) => {
  app.makeMessages(1);
  app.notices = [{ id: "50000000-0000-4000-8000-000000000001", messageId: app.messages[0].id }];
  await page.goto("/schedule");
  const bell = page.locator(".chat-notice-trigger, .chat-push-trigger");
  await expect(bell.locator(".chat-notice-count")).toHaveText("1");
  const failure = app.hold("list_important_notifications_for_member", { status: 400, data: { message: "fixture" } });
  failure.release();
  await bell.click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("通知加载失败");
  await expect(panel.getByRole("listitem")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  await bell.click();
  await expect(panel).toContainText("回归消息 1");
  await panel.getByRole("button", { name: /取消重要通知 ·/ }).click();
  const check = page.getByRole("dialog", { name: "取消重要通知" });
  await expect(check).toContainText("所有家人");
  expect(app.count("remove_important_notification")).toBe(0);
  await check.getByRole("button", { name: "取消重要通知" }).click();
  await expect(bell.locator(".chat-notice-count")).toHaveCount(0);
  expect(app.count("remove_important_notification")).toBe(1);
  expect(app.messages).toHaveLength(1);
});

test("the notes bell opens the local inbox and restores the tabs when closed", async ({ page }) => {
  await page.goto("/notes");
  await page.locator(".chat-push-trigger").click();
  await page.getByRole("dialog").getByRole("link", { name: /便签 · 完成动态/ }).click();
  const inbox = page.getByRole("dialog");
  await expect(inbox).toContainText("还没有完成动态");
  await expect(page.locator(".family-dock")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(inbox).toBeHidden();
  await expect(page.locator(".family-dock")).toBeVisible();
});

for (const [tab, rpc] of [
  ["me", "list_family_members_for_member"],
  ["schedule", "get_personal_dashboard_for_member"],
  ["notes", "list_note_board"],
] as const) {
  test(tab + " keeps the current tab and reports the actual manual refresh result", async ({ page, app }) => {
    await page.goto("/" + tab);
    const menu = page.locator(".chat-family-trigger");
    await expect(menu).toBeVisible();
    await expect.poll(() => app.count(rpc)).toBeGreaterThan(0);
    const refresh = async () => {
      await menu.click();
      await page.getByRole("dialog").getByRole("button", { name: "刷新", exact: true }).click();
    };
    const status = page.locator(".family-header .chat-refresh-status");
    const pending = app.hold(rpc);
    try {
      await refresh();
      await pending.arrived;
      await expect(status).toHaveText("刷新中…");
      await expect(page.locator(".family-dock")).toBeVisible();
      await menu.click();
      await expect(page.getByRole("dialog").getByRole("button", { name: /刷新中/ })).toBeDisabled();
      await page.keyboard.press("Escape");
    } finally {
      pending.release();
    }
    await expect(status).toHaveText("刷新成功");
    if (tab === "schedule" || tab === "me") {
      app.hold(rpc, { status: 400, data: { message: "fixture-error" } }).release();
      await refresh();
      await expect(status).toHaveText("刷新失败");
      await expect(page.getByRole("alert").first()).toBeVisible();
    }
    expect(new URL(page.url()).pathname).toBe("/" + tab);
  });
}
