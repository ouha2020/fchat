import { expect, test } from "./fixtures";

const search = "search_schedule_items_for_member";
const members = "list_family_members_for_member";
const schedule = "/schedule?view=month&date=2026-10-05";

for (const [url, rpc] of [
  [schedule, search],
  ["/album", "list_album_items"],
  ["/me", "get_personal_dashboard_for_member"],
  ["/members", members],
  ["/settings", "get_family_settings_for_member"],
] as const) {
  test(`Japanese cold start at ${url} validates once before loading data`, async ({ app, page }) => {
    await page.addInitScript(() => localStorage.setItem("family-chat:language", "ja"));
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
    await expect(page.getByRole("button", { name: "新建", exact: true })).toBeDisabled();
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
