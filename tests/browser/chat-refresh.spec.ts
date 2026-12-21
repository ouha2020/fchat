import type { Page } from "@playwright/test";
import { expect, otherMemberId, session, test } from "./fixtures";

const messagesRpc = "list_messages_for_member";
const unavailable = { status: 400, data: { message: "fixture-unavailable" } };
const family = (page: Page) => page.getByRole("button", { name: /家庭菜单/ });
const feedback = (page: Page) => page.locator(".chat-refresh-status");
const failure = (page: Page) => page.locator(".chat-head-layer").getByRole("alert");

async function refresh(page: Page) {
  await family(page).click();
  await page.getByRole("dialog").getByRole("button", { name: "刷新", exact: true }).click();
}

async function pull(page: Page, dx = 0, dy = 120, multi = false) {
  await page.getByRole("log").evaluate((log, gesture) => {
    log.scrollTop = 0;
    const start = new Touch({ identifier: 1, target: log, clientX: 80, clientY: 180 });
    const end = new Touch({ identifier: 1, target: log, clientX: 80 + gesture.dx, clientY: 180 + gesture.dy });
    const touches = [start];
    if (gesture.multi) touches.push(new Touch({ identifier: 2, target: log, clientX: 200, clientY: 200 }));
    log.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches }));
    log.dispatchEvent(new TouchEvent("touchend", { bubbles: true, changedTouches: [end] }));
  }, { dx, dy, multi });
}

test("chat refresh ignores sideways, short and multi-touch gestures but accepts a vertical pull", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  const reads = app.count("list_family_members_for_member");
  await pull(page, 195, 89);
  await pull(page, 0, 72);
  await pull(page, 0, 120, true);
  await expect(feedback(page)).toBeEmpty();
  expect(app.count("list_family_members_for_member")).toBe(reads);
  await pull(page, 15, 115);
  await expect(feedback(page)).toHaveText("刷新成功");
  expect(app.count("list_family_members_for_member")).toBe(reads + 1);
});

test("chat refresh shares one pending request, restores a missed message and clears success", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  await expect(feedback(page)).toBeEmpty();
  const reads = app.count(messagesRpc);
  const memberReads = app.count("list_family_members_for_member");
  app.makeMessages(3);
  const gate = app.hold(messagesRpc);
  await refresh(page);
  await gate.arrived;
  await expect(feedback(page)).toHaveText("刷新中…");
  await expect(feedback(page)).toHaveCSS("pointer-events", "none");
  await pull(page);
  await family(page).click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("button", { name: "刷新中…" })).toBeDisabled();
  await page.keyboard.press("Escape");
  gate.release();
  await expect(feedback(page)).toHaveText("刷新成功");
  await expect(page.getByText("回归消息 3", { exact: true })).toHaveCount(1);
  await expect(feedback(page)).toBeEmpty();
  expect(app.count(messagesRpc)).toBe(reads + 1);
  expect(app.count("list_family_members_for_member")).toBe(memberReads + 1);
});

test("chat refresh preserves the whisper and cached thread on pull failure, then retries", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto(`/chat?whisper=${otherMemberId}`);
  const draft = page.getByRole("textbox", { name: /回归家人/ });
  await draft.fill("合成私密草稿");
  app.hold(messagesRpc, unavailable).release();
  await pull(page);
  await expect(feedback(page)).toHaveText("刷新中…");
  await expect(failure(page)).toHaveText("刷新失败");
  await expect(feedback(page)).toBeEmpty();
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  await expect(draft).toHaveValue("合成私密草稿");
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(failure(page)).toHaveCount(0);
  await expect(feedback(page)).toHaveText("刷新成功");
  await expect(draft).toHaveValue("合成私密草稿");
  expect(app.count("send_message")).toBe(0);
});

test("chat refresh reports an occupied sync lock instead of success from cache", async ({ page, app }) => {
  app.makeMessages(1);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(1);
  const reads = app.count(messagesRpc);
  await page.evaluate(owner => {
    const version = localStorage.getItem("family-chat:message-cache-version:" + owner);
    localStorage.setItem("sync_lock:" + owner, JSON.stringify({ version, id: "fixture", expiresAt: Date.now() + 30_000 }));
  }, `${session.family_id}:${session.member_id}`);
  await refresh(page);
  await expect(failure(page)).toHaveText("刷新失败，消息仍在同步");
  expect(app.count(messagesRpc)).toBe(reads);
  await page.getByRole("button", { name: /关闭提示 刷新失败/ }).click();
  await expect(family(page)).toBeFocused();
  await expect(failure(page)).toHaveCount(0);
});

test("chat refresh shows an offline failure without a request and allows retry after reconnect", async ({ page, app, context }) => {
  app.makeMessages(1);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(1);
  await context.setOffline(true);
  await expect(page.getByText("当前离线，联网后可继续发送")).toBeVisible();
  const reads = app.count(messagesRpc);
  await refresh(page);
  await expect(failure(page)).toHaveText("刷新失败，当前离线");
  const retry = page.getByRole("button", { name: "重试", exact: true });
  await expect(retry).toBeDisabled();
  expect(app.count(messagesRpc)).toBe(reads);
  await context.setOffline(false);
  await expect(failure(page)).toHaveText("刷新失败");
  await retry.click();
  await expect(feedback(page)).toHaveText("刷新成功");
  await context.setOffline(true);
  await expect(page.getByText("当前离线，联网后可继续发送")).toBeVisible();
  await expect(feedback(page)).toBeEmpty();
  await expect(failure(page)).toHaveCount(0);
});

test("chat refresh protects a removed whisper target while assistant data is still pending", async ({ page, app }) => {
  await page.goto(`/chat?whisper=${otherMemberId}`);
  const draft = page.getByRole("textbox");
  await draft.fill("合成私密草稿");
  const cards = app.hold("list_assistant_action_cards_for_member");
  app.members[1].status = "removed";
  await refresh(page);
  await cards.arrived;
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  await expect(feedback(page)).toHaveText("刷新中…");
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeDisabled();
  await draft.press("Enter");
  cards.release();
  await expect(feedback(page)).toHaveText("刷新成功");
  await expect(draft).toHaveValue("合成私密草稿");
  expect(app.count("send_message")).toBe(0);
});

test("chat refresh stops on disconnect and a stale member reply cannot undo a retry", async ({ page, app, context }) => {
  app.makeMessages(2);
  await page.goto(`/chat?whisper=${otherMemberId}`);
  const draft = page.getByRole("textbox");
  await draft.fill("合成未发送草稿");
  const old = app.hold("list_family_members_for_member");
  await refresh(page);
  await old.arrived;
  await expect(feedback(page)).toHaveText("刷新中…");
  await context.setOffline(true);
  await expect(failure(page)).toHaveText("刷新失败，当前离线");
  await expect(feedback(page)).toBeEmpty();
  app.members[1].status = "removed";
  await context.setOffline(false);
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(feedback(page)).toHaveText("刷新成功");
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  old.release();
  await old.finished;
  await expect(feedback(page)).toBeEmpty();
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  await expect(draft).toHaveValue("合成未发送草稿");
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  expect(app.count("send_message")).toBe(0);
});

test("chat refresh reports a partial failure even when messages were updated", async ({ page, app }) => {
  app.makeMessages(2);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  app.makeMessages(3);
  app.hold("list_assistant_action_cards_for_member", unavailable).release();
  await refresh(page);
  await expect(failure(page)).toHaveText("部分内容刷新失败");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect(feedback(page)).toBeEmpty();
});

test("chat refresh releases a timed-out request and ignores late completion", async ({ page, app }) => {
  await page.clock.install();
  app.makeMessages(1);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(1);
  const gate = app.hold("list_family_members_for_member");
  await refresh(page);
  await gate.arrived;
  await page.clock.fastForward(16_000);
  await expect(failure(page)).toHaveText("刷新失败");
  gate.release();
  await gate.finished;
  await expect(failure(page)).toHaveText("刷新失败");
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(feedback(page)).toHaveText("刷新成功");
});

test("cold chat reads each initial list once even when a metadata response is delayed", async ({ page, app }) => {
  app.makeMessages(100);
  const gate = app.hold("list_family_members_for_member");
  await page.goto("/chat");
  await gate.arrived;
  // The first page can start before the profile request finishes.
  await expect.poll(() => app.count(messagesRpc)).toBe(1);
  gate.release();
  await expect(page.getByText("回归消息 100", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox")).toBeEditable();
  for (const name of [messagesRpc, "list_family_members_for_member",
    "list_important_notifications_for_member", "list_assistant_action_cards_for_member"]) {
    expect(app.count(name), name).toBe(1);
  }
});

test("a failed cold read can be retried without losing the active identity", async ({ page, app }) => {
  app.makeMessages(2);
  app.hold(messagesRpc, unavailable).release();
  await page.goto("/chat");
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.locator("[data-message-id]")).toHaveCount(2);
  expect(app.count(messagesRpc)).toBe(2);
});

test("japanese locale cold chat validates and fetches messages only once", async ({ page, app }) => {
  app.makeMessages(3);
  await page.addInitScript(() => {
    if (location.origin === "http://127.0.0.1:3101") {
      localStorage.setItem("family-chat:language", "ja");
    }
  });
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect(page.getByRole("textbox")).toBeEditable();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  expect(app.count("validate_member")).toBe(1);
  expect(app.count(messagesRpc)).toBe(1);
});
