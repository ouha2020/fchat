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
  } finally {
    pending.release();
  }
  await expect(page.getByText("回归日程 A", { exact: true }).first()).toBeVisible();
  expect(app.count(search)).toBe(1);
  expect(app.count(members)).toBe(1);
});
