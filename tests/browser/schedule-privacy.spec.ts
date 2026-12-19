import type { Page } from "@playwright/test";
import { test, expect, itemA, otherMemberId, session } from "./fixtures";

const detail = `/schedule?view=day&date=2026-10-05&item=${itemA}`;
const write = "create_schedule_context_event";

async function openPicker(page: Page) {
  await page.getByRole("button", { name: "记录选项" }).click();
  await page.getByRole("menuitem", { name: "悄悄话" }).click();
}

async function selectWhisper(page: Page) {
  await openPicker(page);
  await page.getByRole("button", { name: /回归家人/ }).click();
  const input = page.getByRole("textbox", { name: "悄悄话给 回归家人" });
  await expect(input).toBeFocused();
  return input;
}

test("opening and cancelling the schedule picker never chooses a recipient", async ({ page, app }) => {
  await page.goto(detail);
  const input = page.getByPlaceholder("写一条记录");
  await input.fill("合成记录");
  await openPicker(page);
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("合成记录");
  expect(app.count(write)).toBe(0);
});

test("a private schedule draft cannot become a family post when leaving whisper mode", async ({ page, app }) => {
  await page.goto(detail);
  const input = await selectWhisper(page);
  const exit = page.getByRole("button", { name: "退出", exact: true });
  await input.fill("合成私密草稿");
  await exit.click();
  const discard = page.getByRole("button", { name: "放弃草稿" });
  await expect(discard).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(exit).toBeFocused();
  await expect(input).toHaveValue("合成私密草稿");
  await exit.click();
  await discard.click();
  const family = page.getByPlaceholder("写一条记录");
  await expect(family).toHaveValue("");
  await family.press("Enter");
  expect(app.count(write)).toBe(0);
  expect(app.count("/api/schedule/collaboration-notify")).toBe(0);
});

test("private record keeps recipient, response and draft across expand, edit and IME composition", async ({ page, app }) => {
  await page.goto(detail);
  const input = await selectWhisper(page);
  await input.fill("合成私密草稿");
  await page.getByRole("button", { name: "最大化日程会话" }).click();
  await expect(input).toHaveValue("合成私密草稿");
  await input.fill("合成已编辑");
  await page.getByRole("button", { name: "还原日程会话" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { level: 2, name: "回归日程 A" })).toBeVisible();
  await expect(page.getByText("已确认", { exact: true }).first()).toBeVisible();
  await expect(input).toHaveValue("合成已编辑");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await input.press("Shift+Enter");
  await expect(input).toHaveValue("合成已编辑\n");
  expect(app.count(write)).toBe(0);
  const req = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/" + write));
  await input.press("Enter");
  const body = (await req).postDataJSON();
  expect(body.p_visibility).toBe("private");
  expect(body.p_recipient_member_id).toBe(otherMemberId);
  await expect(input).toHaveValue("");
  await expect.poll(() => app.count("/api/schedule/collaboration-notify")).toBe(1);
  expect(app.count(write)).toBe(1);
});

test("a changed schedule audience pauses all channels and never substitutes another member", async ({ page, app }) => {
  const replacement = "20000000-0000-4000-8000-000000000009";
  const members = app.hold("list_family_members_for_member", { data: [
    { ...session, id: session.member_id, status: "active" },
    { ...session, id: otherMemberId, nickname: "回归家人", status: "active" },
    { ...session, id: replacement, nickname: "新负责人", status: "active" },
  ] });
  members.release();
  await page.goto(detail);
  const input = await selectWhisper(page);
  await input.fill("合成待重选草稿");
  await expect.poll(() => app.channels.some(c => c.topic.includes("schedule-events:"))).toBe(true);
  app.items[0] = { ...app.items[0], visibility: "private", assignee_member_id: replacement, assignee_nickname: "新负责人" };
  app.scheduleEvent();
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "录制语音" })).toBeDisabled();
  await page.locator("textarea").press("Enter");
  expect(app.count(write)).toBe(0);
  await page.getByRole("button", { name: "重新选人" }).click();
  await page.getByRole("button", { name: /新负责人/ }).click();
  await expect(page.getByPlaceholder("悄悄话给 新负责人")).toHaveValue("合成待重选草稿");
  expect(app.count(write)).toBe(0);
});

test("a schedule location uses the selected whisper recipient exactly once", async ({ page, app, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.6, longitude: 139.7 });
  await page.goto(detail);
  await selectWhisper(page);
  await page.getByRole("button", { name: "记录选项" }).click();
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/" + write));
  await page.getByRole("menuitem", { name: "发送位置" }).click();
  expect((await request).postDataJSON()).toMatchObject({
    p_visibility: "private", p_recipient_member_id: otherMemberId,
    p_event_type: "location", p_latitude: 35.6, p_longitude: 139.7,
  });
  await expect.poll(() => app.count("/api/schedule/collaboration-notify")).toBe(1);
  expect(app.count(write)).toBe(1);
});

for (const width of [360, 390, 430]) {
  test(`focused private draft stays reachable when the keyboard opens at ${width}px`, async ({ page, app }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(detail);
    const input = await selectWhisper(page);
    const text = "合成日程私聊家族の予定".repeat(22);
    await input.fill(text);
    const send = page.getByRole("button", { name: "发送", exact: true });
    for (const size of [{ width, height: 520 }, { width: 844, height: width }, { width, height: 844 }]) {
      await page.setViewportSize(size);
      for (const control of [input, send]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        await expect.poll(() => control.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
      }
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(text);
      await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    }
    expect(app.count(write)).toBe(0);
    expect(app.count("/api/schedule/collaboration-notify")).toBe(0);
  });
}

test("an acknowledgement cannot erase a retyped identical private schedule draft", async ({ page, app }) => {
  await page.goto(detail);
  const input = await selectWhisper(page);
  const message = "知道了";
  await input.fill(message);
  const pending = app.hold(write);
  await input.press("Enter");
  await pending.arrived;
  await input.clear();
  await input.fill(message);
  pending.release();
  await expect(page.getByText("评论已发送", { exact: true })).toBeVisible();
  await expect(input).toHaveValue(message, { timeout: 2000 });
  expect(app.count(write)).toBe(1);
});
