import { openPageSearch, expect, itemA, session, test, simulateDeviceLanguage } from "./fixtures";

const search = "search_schedule_items_for_member";
const members = "list_family_members_for_member";
const dashboard = "get_personal_dashboard_for_member";
const schedule = "/schedule?view=month&date=2026-10-05";

test("a validated month shows only cached family counts until the server replaces them", async ({ page, app }) => {
  app.items[1].visibility = "private";
  await page.goto(schedule);
  await expect(page.getByText("回归日程 B", { exact: true }).first()).toBeVisible();
  const stored = () => page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith("family-chat:schedule-months:"))
    .map(key => localStorage.getItem(key)));
  expect(await stored()).toHaveLength(1);
  expect(JSON.stringify(await stored())).not.toMatch(/回归日程|合成备注|member_token|family_code/);

  const validation = app.hold("validate_member");
  const pending = app.hold(search, { data: [] });
  const preview = page.getByText("暂显上次同步的家庭日程数量，正在更新…", { exact: true });
  try {
    await page.reload();
    await validation.arrived;
    await expect(preview).toHaveCount(0);
    expect(app.count(search)).toBe(1);
    validation.release();
    await pending.arrived;
    await expect(preview).toBeVisible();
    await expect(page.getByRole("button", { name: / 1 项$/ })).toHaveCount(1);
    await expect(page.getByText(/回归日程/)).toHaveCount(0);
  } finally {
    validation.release();
    pending.release();
  }
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole("button", { name: / 1 项$/ })).toHaveCount(0);
  await expect(page.getByText(/回归日程/)).toHaveCount(0);
  expect(app.count(search)).toBe(2);
});

test("an expired membership clears the month preview before any schedule request", async ({ page, app }) => {
  const hasCache = () => page.evaluate(() =>
    Object.keys(localStorage).some(key => key.startsWith("family-chat:schedule-months:")));
  await page.goto(schedule);
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  expect(await hasCache()).toBe(true);

  app.hold("validate_member", { data: [] }).release();
  await page.reload();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("family-chat:session") === null)).toBe(true);
  expect(await hasCache()).toBe(false);
  await expect(page.getByText(/回归日程|暂显上次同步/)).toHaveCount(0);
  expect(app.count(search)).toBe(1);
});

for (const [url, rpc] of [
  [schedule, search],
  ["/album", "list_album_items"],
  ["/me", members],
  ["/schedule", dashboard],
  ["/members", members],
  ["/settings", "get_family_settings_for_member"],
] as const) {
  test(`Japanese cold start at ${url} validates once before loading data`, async ({ app, page }) => {
    await page.addInitScript(simulateDeviceLanguage, "ja-JP");
    const validation = app.hold("validate_member");
    try {
      await page.goto(url);
      await validation.arrived;
      await expect(page.locator("html")).toHaveAttribute("lang", "ja");
      expect(app.count("validate_member")).toBe(1);
      expect(app.count(rpc)).toBe(0);
      expect(app.count(members)).toBe(0);
      expect(app.count("list_schedule_items_for_member")).toBe(0);
      await expect(page.getByText(/回归日程 A|回归家人|回归家庭/)).toHaveCount(0);
    } finally {
      validation.release();
    }
    await expect.poll(() => app.count(rpc)).toBe(1);
    await page.evaluate(() => new Promise<void>(done =>
      requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    expect(app.count("validate_member")).toBe(1);
    expect(app.count(rpc)).toBe(1);
  });
}

test("month search starts before the member list settles and consumes its first result once", async ({ app, page }) => {
  const pending = app.hold(members);
  try {
    await page.goto(schedule);
    await pending.arrived;
    await expect.poll(() => app.count(search)).toBe(1);
    await expect.poll(() => app.count("list_schedule_items_for_member")).toBe(1);
    await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
    await page.locator(".chat-family-trigger").click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "新建日程", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
  } finally {
    pending.release();
  }
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  expect(app.count(search)).toBe(1);
  expect(app.count(members)).toBe(1);
});

test("a failed initial range retries without starting another member check", async ({ app, page }) => {
  const failure = app.hold(search, { status: 400, data: { message: "bad_range" } });
  failure.release();
  await page.goto(schedule);
  await expect(page.getByText("日程暂未更新，请重试")).toBeVisible();
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  expect(app.count(search)).toBe(2);
  expect(app.count("validate_member")).toBe(1);
});

test("a late month cannot replace the next range or trigger an RSC navigation", async ({ app, page }) => {
  const requests: string[] = [];
  page.on("request", req => {
    if (req.headers().rsc && new URL(req.url()).pathname === "/schedule") requests.push(req.method());
  });
  // Two forward steps land on the fixture month. A stale replacement would
  // be visible in that same grid, even when this test runs in a different year.
  await page.clock.setFixedTime(new Date("2026-08-05T12:00:00Z"));
  await page.goto("/schedule");
  const next = page.getByRole("button", { name: "下一页", exact: true });
  await expect(next).toBeVisible();
  await expect(page).toHaveURL(/view=month&date=/);
  await expect.poll(() => app.count(search)).toBe(1);
  const pending = app.hold(search, { data: [{ ...app.items[0], title: "过期范围" }] });
  try {
    await next.click();
    await pending.arrived;
    await next.click();
    await expect.poll(() => app.count(search)).toBe(3);
  } finally {
    pending.release();
  }
  await pending.finished;
  await expect(page.locator("section[aria-busy]")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("过期范围")).toHaveCount(0);
  expect(requests).toEqual([]);
});

for (const [language, width, heading, next] of [
  ["zh", 360, "今天我负责", "下一页"],
  ["ja", 390, "今日の担当", "次へ"],
  ["en", 430, "Assigned to me today", "Next"],
] as const) {
  test("personal groups follow the calendar without a fourth tab in " + language, async ({ page, app }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.addInitScript(simulateDeviceLanguage, language);
    app.hold(dashboard, { data: { upcoming: [{ ...app.items[0], title: "接孩子放学", visibility: "private" }] } }).release();
    await page.goto(schedule);
    const tabs = page.locator(".view-switch");
    await expect(tabs.getByRole("button")).toHaveCount(3);
    await expect(tabs.getByRole("button").first()).toHaveAttribute("aria-pressed", "true");
    const header = page.locator(".app-page > header");
    await expect(header).toHaveText({ zh: "家庭日程", ja: "家族の予定", en: "Family calendar" }[language]);
    await expect(header.locator("button, p")).toHaveCount(0);
    const summary = page.locator(".personal-schedule");
    await expect(summary.getByRole("heading", { level: 2 })).toHaveCount(4);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toHaveCount(1);
    expect(await summary.evaluate(node => !!node.previousElementSibling?.querySelector(".grid-cols-7"))).toBe(true);
    expect(app.count(dashboard)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await tabs.getByRole("button").evaluateAll(buttons =>
      buttons.every(button => button.clientHeight >= 44 && button.scrollWidth <= button.clientWidth))).toBe(true);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator("header h1, .view-switch button, .personal-schedule button").evaluateAll(nodes =>
      nodes.every(node => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1))).toBe(true);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.getByRole("button", { name: next, exact: true }).click();
    await expect(page).toHaveURL(/view=month&date=2026-11-/);
    await expect(summary.getByRole("heading", { level: 2 })).toHaveCount(4);
    expect(app.count(dashboard)).toBe(1);
  });
}

test("personal schedule can retry in place and shows all four empty groups", async ({ page, app }) => {
  app.hold(dashboard, { status: 400, data: { message: "fixture-dashboard-error" } }).release();
  await page.goto(schedule);
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  await page.getByRole("alert").getByRole("button", { name: "重试" }).click();
  for (const label of [
    "今天没有需要你负责的日程", "暂时没有即将开始的日程", "还没有你创建的日程", "最近还没有完成记录",
  ]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  expect(app.count("validate_member")).toBe(1);
  await expect(page.locator(".personal-schedule").getByText("0", { exact: true })).toHaveCount(0);
  expect(app.count(dashboard)).toBe(2);
  expect(app.count(search)).toBe(1);
  expect(app.count("list_schedule_items_for_member")).toBe(1);
});

test("opening and completing a private item returns to the same personal schedule", async ({ page, app }) => {
  await page.clock.setFixedTime(new Date("2026-10-05T08:00:00Z"));
  const event = { ...app.items[0], visibility: "private" as const, assignee_member_id: session.member_id,
    assignee_nickname: session.nickname, title: "接孩子放学" };
  app.items = [event];
  const groups = { today_assigned: [event], upcoming: [], created_by_me: [], recent_done: [] };
  app.hold(dashboard, { data: groups }).release();
  await page.goto(schedule);
  const row = page.locator(".personal-schedule").getByRole("button", { name: /接孩子放学.*私人/ });
  await row.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp("view=month.*item=" + itemA));
  expect(app.count("get_schedule_item_for_member")).toBe(1);
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await row.click();
  const done = { ...event, status: "done" as const };
  await expect(sheet.getByRole("button", { name: "标记完成", exact: true })).toBeEnabled();
  app.items = [done];
  app.hold(dashboard, { data: { ...groups, today_assigned: [], recent_done: [done] } }).release();
  await sheet.getByRole("button", { name: "标记完成", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "恢复", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/item=/);
  await expect(page.locator(".view-switch button").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("今天没有需要你负责的日程")).toBeVisible();
  await expect(page.locator(".personal-schedule section").filter({ has: page.getByRole("heading", { name: "最近完成" }) })
    .getByRole("button", { name: /接孩子放学/ })).toBeFocused();
});

test("late summaries cannot replace the calendar or drop its date and filters", async ({ page, app }) => {
  const pending = app.hold(dashboard, { data: { upcoming: [{ ...app.items[0], title: "过期日程" }] } });
  try {
    await page.goto(schedule);
    await pending.arrived;
    await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
    await openPageSearch(page);
    await page.getByPlaceholder("搜索标题或备注").fill("回归");
    await expect(page).toHaveURL(/view=month&date=2026-10-05.*q=/);
  } finally {
    pending.release();
  }
  await pending.finished;
  await expect(page.locator(".personal-schedule")).toHaveCount(0);
  await expect(page.getByText("过期日程")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "月", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("a month revisit previews its own counts but a private filter never does", async ({ page, app }) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await page.addInitScript(simulateDeviceLanguage, "ja-JP");
  app.items[1].visibility = "private";
  await page.goto(schedule);
  const shared = page.getByText("回归日程 A", { exact: true }).first();
  await expect(shared).toBeVisible();
  await page.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(page).toHaveURL(/date=2026-11-/);
  await expect.poll(() => app.count(search)).toBe(2);
  await expect(page.locator("section[aria-busy]")).toHaveAttribute("aria-busy", "false");

  const pending = app.hold(search);
  const preview = page.getByText(/前回の家族の予定件数/);
  try {
    await page.getByRole("button", { name: "前へ", exact: true }).click();
    await pending.arrived;
    await expect(preview).toBeVisible();
    await expect(page.getByRole("button", { name: / 1 件$/ })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    pending.release();
  }
  await expect(shared).toBeVisible();

  const filtered = app.hold(search);
  try {
    await page.goto(schedule + "&visibility=private");
    await filtered.arrived;
    await expect(page.locator("section[aria-busy]")).toHaveAttribute("aria-busy", "true");
    await expect(preview).toHaveCount(0);
    await expect(page.getByRole("button", { name: / 1 件$/ })).toHaveCount(0);
  } finally {
    filtered.release();
  }
  await expect(page.getByText("回归日程 B", { exact: true }).first()).toBeVisible();
  await expect(shared).toHaveCount(0);
});

test("holiday names follow the device language in the month, week and day views", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.addInitScript(simulateDeviceLanguage, "en");
  await page.goto("/schedule?view=month&date=2027-01-11");
  const monthCell = page.locator('button[aria-describedby="holiday-2027-01-11"]');
  await expect(monthCell).toHaveAccessibleDescription("Coming of Age Day");
  await expect(page.getByTitle("Coming of Age Day").locator("[aria-hidden]")).toHaveText("Age");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".schedule-range")).toContainText("Coming of Age Day");
  await expect(page.getByText("Coming of Age Day", { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await expect(page.locator(".schedule-range")).toContainText("Coming of Age Day");
  await page.evaluate(simulateDeviceLanguage, "zh");
  await expect(page.locator(".schedule-range")).toContainText("成人节");
  await page.evaluate(simulateDeviceLanguage, "ja");
  await expect(page.locator(".schedule-range")).toContainText("成人の日");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
