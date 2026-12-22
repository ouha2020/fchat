import type { Page } from "@playwright/test";
import { expect, otherMemberId, session, test } from "./fixtures";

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
