import type { Page } from "@playwright/test";
import { avatarRef, expect, otherMemberId, session, test } from "./fixtures";

test("a live recall replaces a large cached page without losing the active composer", async ({ page, app }) => {
  app.makeMessages(100);
  const rows = page.locator("[data-message-id]");
  const composer = page.getByRole("textbox").first();
  await page.goto("/chat");
  await expect(rows).toHaveCount(100);
  await expect(rows.last()).toContainText("回归消息 100");
  const recalled = "2026-10-06T00:00:00.000Z";
  Object.assign(app.messages[99], { deleted_at: recalled, updated_at: recalled, content: null });
  const live = app.hold("list_messages_for_member");
  try {
    await page.reload();
    await live.arrived;
    await expect(rows).toHaveCount(100);
    await expect(rows.last()).toContainText("回归消息 100");
    await composer.fill("合成未发送草稿");
  } finally {
    live.release();
  }
  await expect(rows.last()).toContainText("对方撤回了一条消息");
  await expect(page.getByText("回归消息 100", { exact: true })).toHaveCount(0);
  await expect(rows).toHaveCount(100);
  await expect(composer).toHaveValue("合成未发送草稿");
  await expect(composer).toBeFocused();
  expect(app.count("validate_member")).toBe(2);
  expect(app.count("list_messages_for_member")).toBe(2);
});

test("a recalled wallpaper disappears with its bubble without replacing the scroller", async ({ page, app }) => {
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
  await expect(log).toHaveCSS("background-image", /linear-gradient.*url\(/);
  // Computed styles list one entry for the scrim and one for the image.
  await expect(log).toHaveCSS("background-size", "cover, cover");
  await expect(log).toHaveCSS("background-repeat", "no-repeat, no-repeat");
  const row = log.locator(`[data-message-id="${image.id}"]`);
  await expect(row.locator('a[href^="/image-preview"]')).toBeVisible();
  await log.evaluate(node => node.setAttribute("data-original-log", "true"));
  await expect.poll(() => app.channels.some(channel =>
    channel.filters.some(filter => filter.table === "message_realtime_events"))).toBe(true);
  const recalled = "2026-10-06T00:00:00.000Z";
  Object.assign(image, { deleted_at: recalled, updated_at: recalled, image_url: null });
  app.messageEvent(image.id);
  await expect(row).toContainText("对方撤回了一条消息");
  await expect(log).toHaveCSS("background-image", "none");
  await expect(log).toHaveAttribute("data-original-log", "true");
});

test("only opening the family menu loads its avatar and closing it restores focus", async ({ app, page }) => {
  Object.assign(app.members[0], { avatar_url: avatarRef });
  app.makeMessages(2);
  app.messages.shift(); // Only the other member is visible in the thread.
  await page.goto("/chat");
  const trigger = page.getByRole("button", { name: /家庭菜单/ });
  await expect(page.locator("a.chat-row-meta")).toBeVisible();
  await expect(page.locator("dialog.chat-family-menu")).toHaveCount(0);
  expect(app.count("/api/media/sign")).toBe(0);
  for (let i = 0; i < 2; i++) {
    await trigger.click();
    await expect(page.locator('dialog.chat-family-menu img[src^="blob:"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(page.locator("dialog.chat-family-menu")).toHaveCount(0);
  }
  expect(app.count("/api/media/sign")).toBe(1);
});

test("offscreen text stays compact during a delayed roster and gains the correct member link", async ({ app, page }) => {
  app.makeMessages(100);
  const gate = app.hold("list_family_members_for_member");
  const rows = page.locator("[data-message-id]");
  const old = rows.nth(25);
  const composer = page.getByRole("textbox").first();
  try {
    await page.goto("/chat");
    await gate.arrived;
    await expect(rows).toHaveCount(100);
    await expect(rows.last().locator("[data-chat-text]")).toBeInViewport();
    await expect(old).toContainText("回归消息 26");
    await expect(old.locator("a, [data-chat-text]")).toHaveCount(0);
    await composer.fill("合成草稿");
  } finally {
    gate.release();
  }
  await expect(old.locator("a")).toHaveAttribute("href", "/album?member=" + otherMemberId);
  await expect(old.locator("[data-chat-text]")).toHaveCount(0);
  await expect(rows.last().locator("[data-chat-text]")).toBeInViewport();
  await expect(composer).toHaveValue("合成草稿");
  await expect(composer).toBeFocused();
});

test("older text keeps its anchor, native search text and keyboard target on the first page", async ({ app, page }) => {
  app.makeMessages(100);
  app.messages[2].recipient_member_id = otherMemberId;
  app.messages[4].content = "https://example.invalid/fixture";
  await page.goto("/chat");
  const rows = page.locator("[data-message-id]");
  await expect(rows).toHaveCount(100);
  await expect(rows.last().locator("[data-chat-text]")).toBeInViewport();
  await expect(rows.nth(2).locator('[data-chat-text="private"]')).toHaveCount(1);
  await expect(rows.nth(4).locator('a[href="https://example.invalid/fixture"]')).toHaveCount(1);
  const old = rows.nth(25);
  await expect(old).toHaveText("回归消息 26");
  await expect(old.locator("[data-chat-text]")).toHaveCount(0);
  const height = await old.evaluate(el => el.getBoundingClientRect().height);
  await old.locator("a").focus();
  const link = old.locator("a.chat-row-meta");
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("href", "/album?member=" + otherMemberId);
  await expect(old.locator("[data-chat-text]")).toHaveText("回归消息 26");
  expect(await old.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
  await page.getByRole("textbox").first().focus();
  await rows.last().scrollIntoViewIfNeeded();
  await expect(old.locator("[data-chat-text]")).toHaveCount(0);
  await old.scrollIntoViewIfNeeded();
  await expect(old.locator("[data-chat-text]")).toBeInViewport();
  expect(app.count("list_messages_for_member")).toBe(1);
});

for (const width of [360, 390, 430, 768]) {
  test(`wrapped history keeps its height, search text and focus at ${width}px`, async ({ page, app }) => {
    app.makeMessages(100);
    app.members[1].nickname = "長い家族の名前".repeat(5);
    for (const [index, row] of app.messages.entries()) {
      row.sender_member_id = index % 4 < 2 ? session.member_id : otherMemberId;
      row.content = index % 2
        ? `続き ${index}\n家庭的长消息 ${"mixedText".repeat(4)}`
        : `历史 ${index} · ${"长い名前を含む家族の連絡".repeat(3)}`;
    }
    await page.setViewportSize({ width, height: 760 });
    await page.goto("/chat");
    const log = page.getByRole("log");
    const rows = log.locator("[data-message-id]");
    await expect(rows).toHaveCount(100);
    await expect(rows.last().locator("[data-chat-text]")).toBeInViewport();
    const pair = [rows.nth(26), rows.nth(27)];
    const height = (i: number) => pair[i].evaluate(el => el.getBoundingClientRect().height);
    for (const font of [16, width === 768 ? 32 : 22]) {
      await page.evaluate(px => { document.documentElement.style.fontSize = px + "px"; }, font);
      await rows.last().scrollIntoViewIfNeeded();
      for (const [i, row] of pair.entries()) {
        await expect(row).toHaveAttribute("data-compact-text", "true");
        await expect(row.locator("[data-chat-text]")).toHaveCount(0);
        await expect(row).toHaveText(app.messages[26 + i].content!);
      }
      const before = await Promise.all([height(0), height(1)]);
      await pair[0].locator("a").focus();
      const meta = pair[0].locator("a.chat-row-meta");
      await expect(meta).toBeFocused();
      await expect(meta).toHaveAttribute("href", "/album?member=" + otherMemberId);
      await pair[0].evaluate(el => el.scrollIntoView({ block: "center" }));
      for (const [i, row] of pair.entries()) {
        await expect(row.locator("[data-chat-text]")).toHaveText(app.messages[26 + i].content!);
        expect(Math.abs(await height(i) - before[i])).toBeLessThan(1);
      }
      expect(await log.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.getByRole("textbox").first().focus();
    }
    expect(app.count("list_messages_for_member")).toBe(1);
  });
}

test("scrolling a decoded photo out of view releases its bitmap without changing the row height", async ({ app, page }) => {
  app.makeMessages(100);
  Object.assign(app.messages[32], {
    message_type: "image", content: null,
    image_url: `storage://chat-images/family/${session.family_id}/history.png`,
  });
  await page.goto("/chat");
  const rows = page.locator("[data-message-id]");
  await expect(rows.last().locator("[data-chat-text]")).toBeInViewport();
  const row = rows.nth(32);
  const image = row.locator('img[src^="blob:"]');
  await row.scrollIntoViewIfNeeded();
  await expect(image).toBeInViewport();
  await expect.poll(() => image.evaluate(el => (el as HTMLImageElement).naturalHeight)).toBe(96);
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const height = await row.evaluate(el => el.getBoundingClientRect().height);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(image).toHaveCount(0);
  expect(await row.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
  await expect(row.locator("svg")).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await expect(image).toBeInViewport();
  expect(app.count("/api/media/sign")).toBe(1);
});

test("reduced motion shows a static effect that remains dismissible", async ({ app, page }) => {
  app.makeMessages(1);
  app.messages[0].effect_id = "cake";
  app.messages[0].effect_caption = "回归庆祝";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chat");
  await page.locator("[data-chat-text]").click();
  const overlay = page.getByRole("button", { name: "关闭动画" });
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("回归庆祝");
  expect(await overlay.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await overlay.press("Enter");
  await expect(overlay).toHaveCount(0);
});

function holdInitialSnapshot(page: Page) {
  return page.addInitScript(() => {
    const openCursor = IDBIndex.prototype.openCursor;
    IDBIndex.prototype.openCursor = function (...args) {
      const request = openCursor.apply(this, args);
      if (this.name === "by_owner_created" && this.objectStore.transaction.mode === "readonly" &&
          this.objectStore.transaction.db.name === "family-chat-cache") {
        IDBIndex.prototype.openCursor = openCursor;
        // Hold the terminal event only. Native cursors cannot continue once
        // their transaction completes.
        const hold = (event: Event) => {
          if (request.result) return;
          request.removeEventListener("success", hold);
          event.stopImmediatePropagation();
          Reflect.set(window, "releaseInitialSnapshot", () => request.dispatchEvent(new Event("success")));
        };
        request.addEventListener("success", hold);
      }
      return request;
    };
  });
}

test("a slow local snapshot does not block the four authorized startup reads", async ({ app, page }) => {
  app.makeMessages(3);
  await holdInitialSnapshot(page);
  const reads = [
    "list_messages_for_member", "list_family_members_for_member",
    "list_important_notifications_for_member", "list_assistant_action_cards_for_member",
  ];
  await page.goto("/chat");
  await page.waitForFunction(() => typeof Reflect.get(window, "releaseInitialSnapshot") === "function");
  try {
    await expect.poll(() => reads.map(name => app.count(name))).toEqual([1, 1, 1, 1]);
    expect(app.count("validate_member")).toBe(1);
    // The response is usable even though the first local read is still held.
    await expect(page.locator("[data-message-id]")).toHaveCount(3);
    await expect(page.getByRole("textbox").first()).toBeEditable();
  } finally {
    await page.evaluate(() => Reflect.get(window, "releaseInitialSnapshot")());
  }
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect(page.getByRole("textbox").first()).toBeEditable();
  expect(reads.map(name => app.count(name))).toEqual([1, 1, 1, 1]);
});

test("a delayed local page still rescues an earlier startup read failure", async ({ app, page }) => {
  app.makeMessages(3);
  await page.goto("/chat");
  const rows = page.locator("[data-message-id]");
  await expect(rows).toHaveCount(3);
  await holdInitialSnapshot(page);
  const failure = app.hold("list_important_notifications_for_member", {
    data: { message: "temporarily unavailable" }, status: 500,
  });
  failure.release();
  await page.reload();
  await failure.finished;
  await page.waitForFunction(() => typeof Reflect.get(window, "releaseInitialSnapshot") === "function");
  await page.evaluate(() => Reflect.get(window, "releaseInitialSnapshot")());
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole("textbox").first()).toBeEditable();
  await expect(page.getByRole("button", { name: "重试", exact: true })).toHaveCount(0);
  expect(app.count("validate_member")).toBe(2);
});
