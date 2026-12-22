import { test, expect, session, otherMemberId } from "./fixtures";

const replacement = { ...session, member_id: otherMemberId, member_token: "replacement-synthetic-token", nickname: "新会话成员" };

test("home validation is consumed once and a quick chat return waits for fresh authorization", async ({ page, app }) => {
  await page.clock.setFixedTime(new Date("2026-10-05T00:00:00Z"));
  app.makeMessages(3);
  await page.goto("/");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  expect(app.count("validate_member")).toBe(1);
  await page.locator('a[href="/me"]').first().click();
  await expect(page.locator('a[href="/settings?from=me"]').first()).toBeVisible();
  const before = app.count("validate_member");
  const expiry = app.hold("validate_member", { data: [] });
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector("[data-message-id]")) Reflect.set(window, "privateRowsRendered", true);
    });
    observer.observe(document.body, { subtree: true, childList: true });
  });
  await page.locator('a[href="/chat"]').first().click();
  try {
    await expect.poll(() => app.count("validate_member") - before).toBe(1);
    await expect(page.locator("[data-message-id]")).toHaveCount(0);
  } finally {
    expiry.release();
  }
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => !!Reflect.get(window, "privateRowsRendered"))).toBe(false);
  expect(app.count("list_messages_for_member")).toBe(1);
});

for (const path of ["/", "/join", "/members", "/settings", "/album", "/me", "/schedule"]) {
  test(`a delayed restore on ${path} cannot restore or erase a replacement identity`, async ({ page, context, app }) => {
    const stale = app.hold("validate_member", { data: [session] });
    await page.goto(path); await stale.arrived;
    // A different tab changes the real shared storage while the first request is outstanding.
    const other = await context.newPage(); await other.goto("/fixture-cache.html");
    app.activeSession = replacement;
    await other.evaluate((local) => localStorage.setItem("family-chat:session", JSON.stringify(local)), replacement);
    stale.release(); await stale.finished;
    await expect.poll(() => other.evaluate(() => JSON.parse(localStorage.getItem("family-chat:session") ?? "null")?.member_id))
      .toBe(replacement.member_id);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("family-chat:session") ?? "null")?.member_id)).toBe(replacement.member_id);
  });
}

test("a failed join restore preserves membership for a later retry", async ({ page, app }) => {
  const stale = app.hold("validate_member", { data: { message: "offline" }, status: 500 });
  await page.goto("/join"); await stale.arrived; stale.release(); await stale.finished;
  await expect(page.getByRole("heading", { name: "加入家庭" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("family-chat:session") ?? "null")?.member_id)).toBe(session.member_id);
});

test("opened member content is retired when another tab signs out", async ({ page, app, context }) => {
  await page.goto("/members"); await expect(page.getByText("回归家人", { exact: true })).toBeVisible();
  const validations = app.count("validate_member");
  const expiry = app.hold("validate_member", { data: [] });
  const other = await context.newPage(); await other.goto("/chat"); await expiry.arrived;
  expiry.release(); await expiry.finished;
  await expect(page).toHaveURL(/\/$/);
  expect(app.count("validate_member") - validations).toBe(1);
  await expect(page.getByText("回归家人", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("family-chat:session"))).toBeNull();
});

for (const path of ["/", "/chat"]) {
  test(`cold entry at ${path} shares one validation and never reads chat data before it succeeds`, async ({ app, page }) => {
    app.makeMessages(3);
    const check = app.hold("validate_member");
    const reads = [
      "list_messages_for_member", "list_family_members_for_member",
      "list_important_notifications_for_member", "list_assistant_action_cards_for_member",
    ];
    try {
      await page.goto(path);
      await check.arrived;
      await page.evaluate(() => new Promise<void>(done =>
        requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await expect(page.locator("[data-message-id]")).toHaveCount(0);
      expect(reads.map(name => app.count(name))).toEqual([0, 0, 0, 0]);
    } finally {
      check.release();
    }
    await expect(page.locator("[data-message-id]")).toHaveCount(3);
    expect(app.count("validate_member")).toBe(1);
    expect(reads.map(name => app.count(name))).toEqual([1, 1, 1, 1]);
  });
}
