import { test, expect, otherMemberId, type AppFixture } from "./fixtures";

function mark(app: AppFixture, count: number) {
  app.notices = app.messages.slice(0, count).map((message, i) => ({
    id: "50000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"),
    messageId: message.id,
  }));
}

for (const [width, language] of [[360, "ja"], [390, "zh"], [430, "en"]] as const) {
  test(`notice control leaves chat and mascot in place at ${width}px and on a short screen`, async ({ page, app }) => {
    app.makeMessages(16);
    app.members[1].nickname = "家族Family".repeat(9);
    app.messages[1].content = "长文本Testing".repeat(20);
    mark(app, 14);
    await page.addInitScript(lang => localStorage.setItem("family-chat:language", lang), language);
    await page.setViewportSize({ width, height: 820 });
    await page.goto("/chat");
    const bell = page.locator(".chat-notice-trigger");
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    await expect(bell).toContainText("14");
    expect(app.count("get_important_notification_read_state")).toBe(0);
    const log = page.getByRole("log");
    await expect(log.locator("[data-message-id]")).toHaveCount(16);
    for (const size of [{ width, height: 820 }, { width, height: 410 }, { width: 780, height: width }]) {
      await page.setViewportSize(size);
      // Chat applies visualViewport.height on the next frame. The previous
      // viewport can still satisfy both the toolbar and bottom checks.
      await expect(page.locator(".chat-scene")).toHaveCSS("height", `${size.height}px`);
      await expect.poll(() => page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const bell = rect(".chat-notice-trigger");
        const search = rect(".chat-search-trigger");
        const mascot = rect("[data-hello]");
        const head = rect(".chat-head-layer");
        return bell.width >= 44 && bell.height >= 44 && bell.left >= mascot.right &&
          bell.right <= search.left && search.right <= innerWidth && head.bottom <= mascot.bottom + 1 &&
          Math.abs(mascot.left + mascot.width / 2 - innerWidth / 2) < 2 &&
          document.documentElement.scrollWidth <= innerWidth;
      })).toBe(true);
      // Wait for text reflow and the ResizeObserver's follow-to-bottom before
      // recording a baseline. A single bottom reading can precede a second layout.
      let previous: number[] = [];
      await expect.poll(async () => {
        const current = await log.evaluate(el => [el.clientHeight, el.scrollHeight, el.scrollTop]);
        const [height, content, top] = current;
        const stable = current.every((value, index) => value === previous[index]);
        previous = current;
        return stable && Math.abs(content - height - top) <= 1;
      }, { message: "chat log settles at the bottom of the resized viewport" }).toBe(true);
      if (size.width > width) {
        // The offscreen long message reflows when first scrolled into view
        // in landscape. Set the reading position before opening the dialog.
        let previousHeight = 0;
        await expect.poll(async () => {
          const [top, height] = await log.evaluate(el => {
            const top = el.scrollTop;
            if (top !== 350) el.scrollTop = 350;
            return [top, el.scrollHeight];
          });
          const stable = height === previousHeight;
          previousHeight = height;
          return stable && top === 350;
        }, { message: "landscape history settles at the chosen position" }).toBe(true);
      }
      const before = await log.evaluate(el => [el.clientHeight, el.scrollTop]);
      await bell.click();
      const panel = page.getByRole("dialog");
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("listitem")).toHaveCount(14);
      await expect(panel.getByRole("listitem").last()).not.toBeInViewport();
      expect(await panel.evaluate(el => {
        const r = el.getBoundingClientRect();
        const list = el.querySelector("ul")!;
        return r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
          list.scrollHeight > list.clientHeight && list.scrollWidth <= list.clientWidth + 1;
      })).toBe(true);
      await panel.getByRole("listitem").last().scrollIntoViewIfNeeded();
      await expect(panel.getByRole("listitem").last()).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(bell).toBeFocused();
      await expect(bell).toHaveAttribute("aria-expanded", "false");
      expect(await log.evaluate(el => [el.clientHeight, el.scrollTop])).toEqual(before);
    }
    await expect(log.locator("[data-message-id]").last()).toHaveCSS("border-top-right-radius", "0px");
    await page.locator(".chat-search-trigger").click();
    await expect(page.getByRole("search")).toBeVisible();
    await expect(bell).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(bell).toBeVisible();
  });
}

test("notice summaries protect location and media, exclude whispers and open the intended original", async ({ page, app }) => {
  app.makeMessages(22);
  Object.assign(app.messages[0], { message_type: "location", latitude: 12.34567, longitude: 54.32109,
    address: "合成位置详情", map_url: "https://maps.example.invalid/hidden", content: "location-body" });
  Object.assign(app.messages[1], { recipient_member_id: otherMemberId, content: "私聊不展示" });
  Object.assign(app.messages[2], { message_type: "audio", audio_duration_ms: 6300, content: "audio-body" });
  Object.assign(app.messages[3], { deleted_at: app.messages[3].created_at, content: "撤回不展示" });
  Object.assign(app.messages[4], { message_type: "image", content: "photo-body" });
  mark(app, 5);
  await page.goto("/chat?whisper=" + otherMemberId);
  const field = page.getByRole("textbox");
  await field.fill("私密草稿");
  const bell = page.getByRole("button", { name: /展开 重要通知/ });
  await expect(bell).toContainText("4");
  await bell.click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("listitem")).toHaveCount(4);
  await expect(panel).toContainText("位置消息");
  await expect(panel).toContainText("语音消息");
  for (const name of ["location", "voice"]) {
    const path = `/ui-icons/${name}.png`;
    const icon = panel.locator(`img[src="${path}"]`);
    await expect(icon).toBeVisible();
    expect(await icon.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return new URL(img.currentSrc).pathname;
    })).toBe(path);
  }
  await expect(panel).toContainText("消息已撤回");
  await expect(panel).toContainText("图片消息");
  await expect(panel).toContainText("已读 1 / 未读 1");
  const summary = await panel.evaluate(el => [el.textContent, ...Array.from(el.querySelectorAll("*"), node =>
    [node.getAttribute("title"), node.getAttribute("aria-label")].join(" "))].join(" "));
  expect(summary).not.toMatch(/合成位置详情|12\.34567|54\.32109|maps\.example|私聊不展示|撤回不展示|location-body|audio-body|photo-body/);
  await panel.getByRole("button", { name: /位置消息/ }).click();
  const target = page.locator(`[data-message-id="${app.messages[0].id}"]`);
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(bell).toContainText("3");
  await expect(field).toHaveValue("私密草稿");
  await expect(field).toHaveAccessibleName(/正在给 回归家人 发悄悄话/);
  expect(app.count("remove_important_notification")).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

test("closing notices never unpins for the family, and unpinning requires confirmation", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  const bell = page.locator(".chat-notice-trigger");
  await expect(page.getByRole("log").locator("[data-message-id]")).toHaveCount(2);
  await expect(bell).toHaveCount(0);
  await page.getByRole("log").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "设为重要通知" }).click();
  await bell.click();
  await page.getByRole("button", { name: "收起 重要通知" }).click();
  await expect(bell).toBeFocused();
  for (const confirm of [false, true]) {
    await bell.click();
    await page.getByRole("button", { name: /取消重要通知 ·/ }).click();
    const check = page.getByRole("dialog", { name: "取消重要通知" });
    await expect(check).toContainText("所有家人");
    expect(app.count("remove_important_notification")).toBe(0);
    if (!confirm) await page.keyboard.press("Escape");
    else await check.getByRole("button", { name: "取消重要通知" }).click();
    await expect(check).toBeHidden();
  }
  await expect(bell).toHaveCount(0);
  expect(app.count("remove_important_notification")).toBe(1);
  expect(app.messages).toHaveLength(2);
});

test("an unavailable read receipt retries on reopen without blocking notices", async ({ page, app }) => {
  app.makeMessages(2);
  mark(app, 1);
  const fail = app.hold("get_important_notification_read_state", { status: 400, data: { message: "fixture" } });
  fail.release();
  await page.goto("/chat");
  const bell = page.locator(".chat-notice-trigger");
  await bell.click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("暂时无法获取已读状态");
  await expect(panel).toContainText("回归消息 1");
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  expect(app.count("get_important_notification_read_state")).toBe(1);
  await bell.click();
  await expect(panel).toContainText("已读 1 / 未读 1");
  expect(app.count("get_important_notification_read_state")).toBe(2);
});

test("recalling a pinned message hides the stale notification preview immediately", async ({ page, app }) => {
  app.makeMessages(2);
  mark(app, 1);
  await page.goto("/chat");
  const original = page.locator(`[data-message-id="${app.messages[0].id}"]`);
  await original.locator('[data-chat-text="mine"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "撤回消息", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "确认", exact: true }).click();
  await expect(original).toContainText("你撤回了一条消息");
  await page.locator(".chat-notice-trigger").click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("消息已撤回");
  await expect(panel).not.toContainText("回归消息 1");
  await expect(panel.locator('[title*="回归消息 1"]')).toHaveCount(0);
  expect(app.count("remove_important_notification")).toBe(0);
});

test("a locally dismissed notice can be restored without changing the family's notice", async ({ page, app }) => {
  app.makeMessages(3);
  mark(app, 1);
  await page.goto("/chat");
  const bell = page.locator(".chat-notice-trigger");
  await bell.click();
  await page.getByRole("dialog").getByRole("button", { name: /回归消息 1/ }).click();
  await expect(bell).toHaveCount(0);
  await page.reload();
  const original = page.locator(`[data-message-id="${app.messages[0].id}"]`);
  await expect(original).toBeVisible();
  await expect(bell).toHaveCount(0);
  await original.press("Shift+F10");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "设为重要通知" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "取消重要通知" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "在本机重新显示通知" }).click();
  await expect(bell).toContainText("1");
  await page.reload();
  await bell.click();
  await expect(page.getByRole("dialog")).toContainText("回归消息 1");
  expect(app.count("add_important_notification")).toBe(0);
  expect(app.count("remove_important_notification")).toBe(0);
});

test("notice opens a message outside the initial history without switching the whisper recipient", async ({ page, app }) => {
  app.makeMessages(128);
  mark(app, 1);
  await page.goto("/chat?whisper=" + otherMemberId);
  await expect(page.locator("[data-message-id]")).toHaveCount(100);
  const original = page.locator(`[data-message-id="${app.messages[0].id}"]`);
  await expect(original).toHaveCount(0);
  const field = page.getByRole("textbox");
  await field.fill("合成私聊草稿");
  await page.locator(".chat-notice-trigger").click();
  await page.getByRole("dialog").getByRole("button", { name: /回归消息 1/ }).click();
  await expect(original).toBeFocused();
  await expect(original).toBeInViewport();
  await expect(field).toHaveValue("合成私聊草稿");
  await expect(field).toHaveAccessibleName(/悄悄话/);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("remove_important_notification")).toBe(0);
});

test("opening an old notice keeps intervening history reachable from search", async ({ page, app }) => {
  app.makeMessages(128);
  mark(app, 1);
  await page.goto("/chat");
  const rows = page.locator("[data-message-id]");
  await expect(rows).toHaveCount(100);
  await page.locator(".chat-notice-trigger").click();
  await page.getByRole("dialog").getByRole("button", { name: /回归消息 1/ }).click();
  await expect(rows.first()).toBeFocused();
  await page.locator(".chat-search-trigger").click();
  const search = page.getByRole("search");
  await search.getByRole("searchbox").fill("回归消息 28");
  await expect(search.getByText("已加载的消息中没有匹配项")).toBeVisible();
  await search.getByRole("button", { name: "加载更早消息" }).click();
  await expect(rows).toHaveCount(128);
  await expect(search).toContainText("1 条结果");
  await search.getByRole("button", { name: "上一条匹配消息" }).click();
  await expect(page.locator(`[data-message-id="${app.messages[27].id}"]`)).toBeInViewport();
});

test("notice history can retry and load a long gap one page per action", async ({ page, app }) => {
  app.makeMessages(224);
  mark(app, 1);
  const cursor = (body: Record<string, unknown>) => body.p_before_id === app.messages[124].id;
  const rpc = "list_messages_before";
  const failed = app.hold(rpc, { status: 400, data: { message: "fixture" } }, cursor);
  failed.release();
  const paused = app.hold(rpc, undefined, cursor);
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/chat?whisper=" + otherMemberId);
  const rows = page.locator("[data-message-id]");
  await expect(rows).toHaveCount(100);
  const draft = page.getByRole("textbox");
  await draft.fill("保留这个草稿");
  await page.locator(".chat-notice-trigger").click();
  await page.getByRole("dialog").getByRole("button", { name: /回归消息 1/ }).click();
  const log = page.getByRole("log");
  const action = log.getByRole("button", { name: "加载中间的消息" });
  await action.click();
  await expect(page.getByText("更早的消息加载失败", { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(101);
  await action.evaluate(button => {
    if (!(button instanceof HTMLButtonElement)) throw new Error("Expected a button");
    button.click();
    button.click();
  });
  await paused.arrived;
  await expect(log.getByRole("button", { name: "加载中…" })).toBeDisabled();
  const requests = app.count(rpc);
  paused.release();
  await expect(rows).toHaveCount(201);
  await expect(action).toBeEnabled();
  expect(app.count(rpc)).toBe(requests);
  await action.click();
  await expect(rows).toHaveCount(224);
  await expect(action).toHaveCount(0);
  expect(await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-message-id"))))
    .toEqual(app.messages.map(row => row.id));
  await expect(draft).toHaveValue("保留这个草稿");
  await expect(draft).toHaveAccessibleName(/正在给 回归家人 发悄悄话/);
  expect(app.count("send_message")).toBe(0);
});

test("a cold push target offers a history gap only outside the latest page", async ({ page, app }) => {
  app.makeMessages(128);
  const rows = page.locator("[data-message-id]");
  const load = page.getByRole("button", { name: "加载中间的消息" });
  await page.goto("/chat?mid=" + app.messages[115].id);
  await expect(rows).toHaveCount(100);
  await expect(load).toHaveCount(0);
  await page.goto("/chat?mid=" + app.messages[0].id);
  await expect(rows).toHaveCount(101);
  await expect(load).toHaveCount(1);
  await load.click();
  await expect(rows).toHaveCount(128);
  await expect(load).toHaveCount(0);
  expect(app.count("send_message")).toBe(0);
});

test("notice receipts update on reopening, without fetching the entire list", async ({ page, app }) => {
  app.makeMessages(24);
  mark(app, 24);
  app.members[1].nickname = "小树之家家人".repeat(10);
  await page.setViewportSize({ width: 360, height: 620 });
  await page.goto("/chat");
  const bell = page.locator(".chat-notice-trigger");
  await expect(bell).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = "22px"; });
  await bell.click();
  const panel = page.getByRole("dialog");
  const entries = panel.getByRole("listitem");
  const rpc = "get_important_notification_read_state";
  await expect(entries.first()).toContainText("已读 1 / 未读 1");
  expect(app.count(rpc)).toBeLessThan(24);
  await expect(entries.nth(1)).toBeInViewport();
  expect(await entries.nth(1).evaluate(el => {
    const time = el.querySelector("time")!;
    const name = time.previousElementSibling!;
    const action = el.querySelector("button")!.getBoundingClientRect();
    return name.clientWidth > 0 && time.getBoundingClientRect().right <= action.right &&
      time.scrollWidth <= time.clientWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
  })).toBe(true);
  await entries.last().scrollIntoViewIfNeeded();
  await expect(entries.last()).toContainText("已读 1 / 未读 1");
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  const next = app.hold(rpc, { data: app.members.map(member => ({
    member_id: member.id, nickname: member.nickname, is_read: true,
  })) }, body => body.p_notification_id === app.notices[0].id);
  next.release();
  await bell.click();
  await expect(entries.first()).toContainText("已读 2 / 未读 0");
  expect(app.count("remove_important_notification")).toBe(0);
});

test("preference write failure still lets the reader open consecutive notices", async ({ page, app }) => {
  app.makeMessages(16);
  mark(app, 2);
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("family-chat:dismissed-important:")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await page.goto("/chat");
  const bell = page.locator(".chat-notice-trigger");
  for (const i of [0, 1]) {
    await expect(bell).toContainText(String(2 - i));
    await bell.click();
    await page.getByRole("dialog").getByRole("button", { name: "回归消息 " + (i + 1) }).click();
    const original = page.locator(`[data-message-id="${app.messages[i].id}"]`);
    await expect(original).toBeFocused();
    await expect(original).toBeInViewport();
  }
  await expect(bell).toHaveCount(0);
  expect(app.count("remove_important_notification")).toBe(0);
});
