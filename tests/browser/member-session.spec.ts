import { test, expect, session, otherMemberId } from "./fixtures";

const replacement = { ...session, member_id: otherMemberId, member_token: "replacement-synthetic-token", nickname: "新会话成员" };

test("chat keeps one frame through validation and first paint without exposing the conversation", async ({ app, page }) => {
  app.makeMessages(4);
  const check = app.hold("validate_member");
  const messages = app.hold("list_messages_for_member");
  const scene = page.locator(".chat-scene");
  try {
    await page.goto("/chat");
    await check.arrived;
    await expect(scene).toHaveCount(1);
    await expect(scene.getByRole("status")).toHaveText("加载中…");
    await expect(page.locator(".app-loading-screen, .chat-dock, [data-message-id], textarea")).toHaveCount(0);
    const initial = await scene.evaluateHandle(node => node);
    check.release();
    await messages.arrived;
    await expect(scene.getByRole("status")).toBeVisible();
    messages.release();
    await expect(scene.locator("[data-message-id]")).toHaveCount(4);
    await expect(scene.locator(".chat-dock")).toBeVisible();
    await expect(page.locator(".app-loading-screen")).toHaveCount(0);
    expect(await initial.evaluate(node => node === document.querySelector(".chat-scene"))).toBe(true);
  } finally {
    check.release();
    messages.release();
  }
});

test("a verified redirect waits for chat before locking and reading, then catches up a late subscription", async ({ app, page }) => {
  app.makeMessages(7);
  const pageRows = app.messages.slice(0, 5);
  const changed = new Date("2026-10-01T00:01:00Z").toISOString();
  const recall = { ...pageRows[1], deleted_at: changed, updated_at: changed };
  const hidden = { ...app.messages[5], recipient_member_id: "another-recipient" };
  app.hold("list_messages_for_member", { data: pageRows.slice().reverse() }).release();
  const delta = app.hold("list_messages_delta", { data: [hidden, app.messages[6], recall] },
    body => body.p_cursor_id === pageRows[4].id && body.p_cursor_updated_at === pageRows[4].updated_at);
  const validation = app.hold("validate_member");
  let resume!: () => void;
  let join!: () => void;
  app.messageJoinGate = new Promise<void>(resolve => { join = resolve; });
  const routeReady = new Promise<void>(resolve => { resume = resolve; });
  let waiting = false;
  await page.route(url => url.pathname === "/chat", async route => {
    waiting = true;
    await routeReady;
    await route.fallback();
  });
  try {
    await page.goto("/");
    await validation.arrived;
    expect(app.count("list_messages_for_member")).toBe(0);
    validation.release();
    await expect.poll(() => waiting).toBe(true);
    expect(app.count("list_messages_for_member")).toBe(0);
    expect(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith("sync_lock:")))).toBe(false);
    await expect(page.locator("[data-message-id]")).toHaveCount(0);
    expect(app.count("list_family_members_for_member")).toBe(0);
  } finally {
    validation.release();
    resume();
  }
  try {
    await expect(page.locator("[data-message-id]")).toHaveCount(5);
    expect(app.count("list_messages_delta")).toBe(0);
    join();
    await expect.poll(() => app.count("list_messages_delta")).toBe(1);
    await expect(page.getByText("回归消息 2", { exact: true })).toHaveCount(1);
  } finally { join(); delta.release(); }
  await expect(page.getByText("回归消息 7", { exact: true })).toHaveCount(1);
  await expect(page.getByText("回归消息 2", { exact: true })).toHaveCount(0);
  await expect(page.locator(`[data-message-id="${hidden.id}"]`)).toHaveCount(0);
  expect(app.count("list_messages_delta")).toBe(1);
  expect(app.count("validate_member")).toBe(1);
  expect(app.count("list_messages_for_member")).toBe(1);
});

test("a slow direct chat subscription fills the gap once from the initial page cursor", async ({ page, app }) => {
  app.makeMessages(4);
  const [first, second, third, fourth] = app.messages;
  app.hold("list_messages_for_member", { data: [second, first] }).release();
  const hidden = { ...fourth, recipient_member_id: "someone-else" };
  const delta = app.hold("list_messages_delta", { data: [third, hidden] },
    body => body.p_cursor_id === second.id && body.p_cursor_updated_at === second.updated_at);
  let resume!: () => void;
  app.messageJoinGate = new Promise<void>(resolve => { resume = resolve; });
  try {
    await page.goto("/chat");
    await expect(page.locator("[data-message-id]")).toHaveCount(2);
    expect(app.count("list_messages_delta")).toBe(0);
  } finally {
    resume();
    delta.release();
  }
  await expect(page.getByText("回归消息 3", { exact: true })).toHaveCount(1);
  await expect(page.locator(`[data-message-id="${hidden.id}"]`)).toHaveCount(0);
  expect(app.count("list_messages_for_member")).toBe(1);
  expect(app.count("list_messages_delta")).toBe(1);
});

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

for (const path of ["/", "/chat", "/join", "/members", "/settings", "/album", "/me", "/schedule"]) {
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

test("an explicit login on the home page retires an outstanding welcome redirect", async ({ page, app }) => {
  const check = app.hold("validate_member", { data: [session] });
  try {
    await page.goto("/");
    await check.arrived;
    await page.getByRole("button", { name: "邮箱登录" }).click();
    await page.locator("#email").fill("owner@example.invalid");
  } finally {
    check.release();
  }
  await check.finished;
  await page.locator("#password").fill("synthetic-input");
  await expect(page.locator("#email")).toHaveValue("owner@example.invalid");
  await expect(page).toHaveURL(/\/$/);
  expect(app.count("list_messages_for_member")).toBe(0);
});

test("a failed join restore preserves membership for a later retry", async ({ page, app }) => {
  const stale = app.hold("validate_member", { data: { message: "offline" }, status: 500 });
  await page.goto("/join"); await stale.arrived; stale.release(); await stale.finished;
  await expect(page.getByRole("button", { name: "用家庭代码加入" })).toHaveAttribute("aria-expanded", "true");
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
