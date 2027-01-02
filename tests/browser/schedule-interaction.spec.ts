import { openPageSearch, test, expect, itemA, otherMemberId, session } from "./fixtures";

const date = "2026-10-05";
for (const width of [360, 390, 430]) {
  test(`creating at ${width}px keeps reminders clear and restores filters`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/schedule?view=month&date=${date}`);
    await openPageSearch(page);
    const query = page.getByPlaceholder("搜索标题或备注");
    await query.fill("回归");
    await expect(page).toHaveURL(/q=/);
    await page.getByRole("region", { name: "搜索日程" }).getByRole("button", { name: "已筛选" }).click();
    await page.locator(".chat-family-trigger").click();
    await page.getByRole("dialog").getByRole("button", { name: "新建日程", exact: true }).click();
    await expect(query).toBeHidden();
    await expect(page.locator("[data-schedule-fields] input").first()).toBeFocused();
    await page.getByRole("combobox", { name: "负责人" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "由我负责" })).toBeFocused();
    await page.keyboard.press("Tab");
    const options = page.getByRole("button", { name: /提醒、重复和备注/ });
    await expect(options).toBeFocused();
    await expect(options).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(options).toHaveAttribute("aria-expanded", "true");
    const remind = page.getByRole("button", { name: "准时提醒", exact: true });
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "清除提醒" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(remind).toBeFocused();
    await expect(remind).toHaveAttribute("aria-pressed", "true");
    await expect(remind).toBeInViewport({ ratio: 1 });
    expect(await remind.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await page.locator(".schedule-form-actions").getByRole("button", { name: "取消" }).click();
    await expect(query).toHaveValue("回归");
    await expect(page.getByRole("region", { name: "搜索日程" }).getByRole("combobox")).toHaveCount(3);
    await page.getByRole("button", { name: "清除筛选" }).click();
    await expect(query).toHaveValue("");
  });
}

test("a member disappearing during navigation never broadens the requested calendar", async ({ page, app }) => {
  await page.clock.setFixedTime(new Date("2026-10-07T08:00:00Z"));
  app.items[0] = { ...app.items[0], assignee_member_id: session.member_id, assignee_nickname: session.nickname };
  await page.goto("/members");
  const calendar = page.getByRole("link", { name: "查看 回归家人 负责的日程" });
  await expect(calendar).toBeVisible();
  app.members = app.members.filter(member => member.id !== otherMemberId);
  await calendar.click();
  await expect(page.getByText("请重新选择一位有效的负责人")).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  expect(app.count("search_schedule_items_for_member")).toBe(0);
  const assignee = page.getByRole("combobox", { name: "负责人", exact: true });
  await expect(assignee.locator("option:checked")).toHaveText("负责人不可用");
  await assignee.selectOption(session.member_id);
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("回归日程 B", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "返回成员页" }).click();
  await expect(page.getByRole("link", { name: "返回聊天" })).toHaveAttribute("href", "/chat");
});

test("malformed and repeated assignees need explicit clearing before all schedules are shown", async ({ page, app }) => {
  for (const query of ["", "invalid", session.member_id + "&assignee=" + otherMemberId]) {
    await page.goto(`/schedule?view=week&date=${date}&assignee=${query}`);
    await expect(page.getByText("请重新选择一位有效的负责人")).toBeVisible();
    await expect(page.locator("article")).toHaveCount(0);
  }
  expect(app.count("search_schedule_items_for_member")).toBe(0);
  await page.getByRole("button", { name: "清除筛选" }).click();
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("回归日程 B", { exact: true }).first()).toBeVisible();
  await expect(page).not.toHaveURL(/assignee=/);
});

test("conversation only publishes after composition ends", async ({ page, app }) => {
  await page.goto(`/schedule?view=day&date=${date}&item=${itemA}`);
  const input = page.getByRole("dialog").getByRole("textbox", { name: "写一条记录" });
  await input.fill("合成记录");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await expect(input).toHaveValue("合成记录");
  expect(app.count("create_schedule_context_event")).toBe(0);
  expect(app.count("/api/schedule/collaboration-notify")).toBe(0);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.count("create_schedule_context_event")).toBe(1);
});

test("card actions never activate detail with Enter or Space", async ({ page, app }) => {
  await page.goto(`/schedule?view=day&date=${date}`);
  const card = page.locator("article").filter({ hasText: "回归日程 A" }).first();
  const remove = card.getByRole("button", { name: "删除", exact: true });
  for (const key of ["Enter", "Space"]) {
    await remove.press(key);
    await expect(page.getByRole("dialog")).toContainText("确定删除");
    await page.keyboard.press("Escape");
    await expect(remove).toBeFocused();
    await expect(page).not.toHaveURL(/item=/);
  }
  expect(app.count("delete_schedule_item")).toBe(0);
  await card.getByRole("button", { name: "标记完成" }).press("Space");
  await expect.poll(() => app.count("set_schedule_item_status")).toBe(1);
  await expect(page).not.toHaveURL(/item=/);
  const open = card.getByRole("button", { name: "回归日程 A" });
  await open.press("Enter");
  await expect(page.getByRole("dialog").getByRole("heading", { name: "回归日程 A", level: 2, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("month event is a keyboard target independent from day selection", async ({ page }) => {
  await page.goto(`/schedule?view=month&date=${date}`);
  const chip = page.getByRole("button", { name: /回归日程 A/ });
  await expect(chip).toBeVisible();
  expect(await chip.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
  await chip.press("Space");
  await expect(page.getByRole("dialog").getByRole("heading", { name: "回归日程 A", level: 2, exact: true })).toBeVisible();
  await expect(page).toHaveURL(/view=month/);
});

test("detail summary retains private scope, long notes and reminder access", async ({ page, app }) => {
  const item = app.items[0];
  item.visibility = "private";
  item.note = "家庭备注".repeat(75);
  item.assignee_nickname = "合成家庭成员".repeat(5);
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(`/schedule?view=day&date=${date}&item=${itemA}`);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("私人", { exact: true })).toBeVisible();
  await expect(dialog.locator("time").first()).toHaveAttribute("datetime", item.starts_at);
  const note = dialog.locator("details").filter({ hasText: "备注" });
  await note.locator("summary").press("Enter");
  await expect(note.locator("p")).toHaveText(item.note);
  await note.locator("summary").press("Space");
  const reminder = dialog.locator("details").filter({ hasText: "提醒状态" });
  await reminder.locator("summary").press("Enter");
  await expect(reminder.locator("p")).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(app.count("create_schedule_context_event")).toBe(0);
});

test("private recurring creation keeps duration across midnight, retries failures and excludes double submit", async ({ page, app }) => {
  const write = "create_schedule_item_with_reminder_rules";
  await page.setViewportSize({ width: 360, height: 568 });
  await page.goto("/schedule?view=day&date=2027-01-31");
  await page.getByRole("button", { name: "新建日程", exact: true }).click();
  const fields = page.locator("[data-schedule-fields]");
  const title = fields.locator('input[maxlength="60"]');
  await title.fill("合成跨月安排");
  await fields.getByRole("combobox", { name: "可见范围" }).selectOption("private");
  await expect(fields.getByText("仅创建者和负责人可见")).toBeVisible();
  await fields.getByRole("combobox", { name: "负责人" }).selectOption(otherMemberId);
  const start = fields.locator('input[type="time"]').first();
  await start.fill("23:45");
  await fields.getByRole("button", { name: "持续 30 分钟" }).click();
  await expect(fields.locator('input[type="date"]').last()).toHaveValue("2027-02-01");
  await expect(fields.locator('input[type="time"]').last()).toHaveValue("00:15");
  await start.fill("23:50");
  await expect(fields.locator('input[type="time"]').last()).toHaveValue("00:20");
  await fields.getByRole("button", { name: /提醒、重复和备注/ }).click();
  await fields.getByRole("combobox", { name: "重复" }).selectOption("weekly");
  await fields.getByRole("textbox", { name: "备注" }).fill("合成备注");
  const create = page.getByRole("button", { name: "创建日程", exact: true });
  const failed = app.hold(write, { status: 503, data: { message: "unavailable" } });
  failed.release();
  await create.click();
  await failed.finished;
  await expect(create).toBeEnabled();
  await expect(title).toHaveValue("合成跨月安排");
  await expect(fields.getByRole("combobox", { name: "可见范围" })).toHaveValue("private");
  const next = app.hold(write);
  const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/" + write));
  await create.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await next.arrived;
  const body = (await sent).postDataJSON();
  expect(body).toMatchObject({
    p_title: "合成跨月安排", p_visibility: "private", p_assignee_member_id: otherMemberId,
    p_note: "合成备注", p_recurrence_rule: "weekly", p_reminder_offsets: [0],
  });
  expect(Date.parse(body.p_ends_at) - Date.parse(body.p_starts_at)).toBe(30 * 60_000);
  await expect(title).toBeDisabled();
  next.release();
  await expect(fields).toHaveCount(0);
  expect(app.count(write)).toBe(2);
});

test("jump to date and active-only filtering preserve the current view, reset and keyboard focus", async ({ page, app }) => {
  app.items[1].status = "done";
  await page.goto("/schedule?view=week&date=2026-10-15");
  const jump = page.getByRole("button", { name: /^跳转日期 ·/ });
  await jump.click();
  const field = page.getByLabel("跳转日期", { exact: true });
  await field.press("Escape");
  await expect(jump).toBeFocused();
  await jump.click();
  await field.fill(date);
  await page.getByRole("button", { name: "跳转日期", exact: true }).click();
  await expect(jump).toBeFocused();
  await expect(page).toHaveURL(/date=2026-10-05/);
  expect(new URL(page.url()).searchParams.get("view")).toBe("week");
  await expect(page.getByText("回归日程 B", { exact: true }).first()).toBeVisible();
  await openPageSearch(page);
  await page.getByRole("button", { name: "仅未完成" }).click();
  await expect(page).toHaveURL(/open=1/);
  await expect(page.getByText("回归日程 B", { exact: true })).toHaveCount(0);
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "清除筛选" }).click();
  await expect(page.getByText("回归日程 B", { exact: true }).first()).toBeVisible();
  await expect(page).not.toHaveURL(/open=1/);
});

test("recurring private edits respect the chosen scope and deletion still requires confirmation", async ({ page, app }) => {
  const write = "update_schedule_item_with_reminder_rules";
  Object.assign(app.items[0], { recurrence_group_id: "70000000-0000-4000-8000-000000000001",
    recurrence_rule: "weekly", visibility: "private" });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(`/schedule?view=day&date=${date}&item=${itemA}`);
  const panel = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "回归日程 A", exact: true }) });
  await panel.getByRole("button", { name: "编辑", exact: true }).click();
  await panel.locator('input[maxlength="60"]').fill("调整后的安排");
  const scope = panel.getByRole("combobox", { name: /^编辑范围/ });
  await expect(scope).toHaveValue("single");
  await scope.selectOption("future");
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/" + write));
  const save = panel.getByRole("button", { name: "保存修改" });
  await save.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  expect((await request).postDataJSON()).toMatchObject({
    p_title: "调整后的安排", p_visibility: "private", p_assignee_member_id: otherMemberId,
    p_item_id: itemA, p_recurrence_scope: "future",
  });
  const deletion = panel.getByRole("combobox", { name: "删除范围" });
  await expect(deletion).toHaveValue("single");
  await deletion.selectOption("all");
  await panel.getByRole("button", { name: "删除", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "删除", exact: true });
  await expect(confirm).toContainText("全部重复日程");
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(deletion).toHaveValue("all");
  expect(app.count(write)).toBe(1);
  expect(app.count("delete_schedule_item")).toBe(0);
});

test("the create arrow preserves the calendar and prompts before discarding changes", async ({ page }) => {
  await page.goto("/schedule?view=week&date=" + date + "&assignee=" + session.member_id);
  const header = page.locator("header");
  const menu = page.locator(".chat-family-trigger");
  const back = header.getByRole("button", { name: "返回家庭日程" });
  await menu.click();
  await page.getByRole("dialog").getByRole("button", { name: "新建日程", exact: true }).click();
  await expect(header.getByRole("link", { name: "返回聊天" })).toHaveCount(0);
  const title = page.locator("[data-schedule-fields] input").first();
  await title.fill("家庭聚餐");
  page.once("dialog", dialog => dialog.dismiss());
  await back.click();
  await expect(title).toHaveValue("家庭聚餐");
  page.once("dialog", dialog => dialog.accept());
  await back.click();
  await expect(menu).toBeFocused();
  await expect(page).toHaveURL(new RegExp("view=week&date=" + date + "&assignee=" + session.member_id));
  await expect(page.getByRole("button", { name: "周", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "我负责", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("browser Back after menu creation closes only the new schedule form", async ({ page }) => {
  await page.goto("/chat");
  await page.goto("/schedule?view=month&date=" + date);
  const header = page.locator("header");
  const menu = page.locator(".chat-family-trigger");
  await menu.click();
  await page.getByRole("dialog").getByRole("button", { name: "新建日程", exact: true }).click();
  await expect(header.getByRole("button", { name: "返回家庭日程" })).toBeVisible();
  await page.goBack();
  await expect(menu).toBeFocused();
  await expect(page).toHaveURL(/\/schedule\?view=month&date=2026-10-05/);
  await expect(page.locator(".personal-schedule")).toBeVisible();
  await expect(header.getByRole("link")).toHaveCount(0);
  await expect(page.locator('.family-dock a[href="/chat"]')).toHaveAttribute("href", "/chat");
  await page.goBack();
  await expect(page).toHaveURL(/\/chat/);
});

for (const populated of [true, false]) {
  test("a date has a create action with focus restoration · " + (populated ? "populated" : "empty"), async ({ page, app }) => {
    if (!populated) app.items = [];
    await page.goto("/schedule?view=month&date=" + date);
    // The center of a busy cell opens its event. Tap the day number above it.
    const day = page.locator('.grid-cols-7 button[aria-pressed="true"]');
    await expect(day).toHaveAccessibleName(populated ? "10/5 2 项" : "10/5 0 项");
    const position = await day.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const number = button.parentElement!.querySelector("span")!.getBoundingClientRect();
      return { x: number.left + number.width / 2 - rect.left, y: number.top + number.height / 2 - rect.top };
    });
    await day.click({ position });
    await expect(page.getByRole("button", { name: "日", exact: true })).toHaveAttribute("aria-pressed", "true");
    if (populated) await expect(page.locator("article").first()).toBeVisible();
    else await expect(page.locator("article")).toHaveCount(0);
    const create = page.getByRole("button", { name: "新建日程", exact: true });
    await create.click();
    await expect(page.locator('[data-schedule-fields] input[type="date"]').first()).toHaveValue(date);
    await page.getByRole("button", { name: "返回家庭日程" }).click();
    await expect(create).toBeFocused();
    await expect(page).toHaveURL(/view=day&date=2026-10-05/);
  });
}
