import { test, expect } from "./fixtures";

test("chat navigation keeps presence active and an actual hide sends one inactive signal", async ({ app, page }) => {
  app.makeMessages(3);
  const states: string[] = [];
  await page.route("**/api/push/presence", async route => {
    const { currentPage, isActive } = route.request().postDataJSON();
    states.push(currentPage + (isActive ? "+" : "-"));
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect.poll(() => states.includes("chat+")).toBe(true);
  await page.locator('a[href="/me"]').first().click();
  await expect.poll(() => states.includes("me+")).toBe(true);
  await page.locator('a[href="/settings?from=me"]').first().click();
  await expect.poll(() => states.includes("settings+")).toBe(true);
  await page.locator('a[href="/chat"]').first().click();
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect.poll(() => states.at(-1)).toBe("chat+");
  expect(states.filter(state => state.endsWith("-"))).toEqual([]);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
  });
  await expect.poll(() => states.at(-1)).toBe("chat-");
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
  });
  await expect.poll(() => states.at(-1)).toBe("chat+");
  expect(states.filter(state => state.endsWith("-"))).toEqual(["chat-"]);
  const other = await page.context().newPage();
  await other.goto("/fixture-cache.html");
  await other.evaluate(() => localStorage.removeItem("family-chat:session"));
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => states.filter(state => state.endsWith("-"))).toEqual(["chat-", "chat-"]);
});

test("a visibility, pageshow, focus and online burst refreshes chat only once", async ({ app, page }) => {
  app.makeMessages(5);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(5);
  const methods = ["list_family_members_for_member", "list_important_notifications_for_member",
    "list_assistant_action_cards_for_member"];
  const before = methods.map(name => app.count(name));
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  const changes = () => methods.map((name, i) => app.count(name) - before[i]);
  await expect.poll(changes).toEqual([1, 1, 1]);
  await expect(page.getByRole("textbox").first()).toBeEditable();
  expect(changes()).toEqual([1, 1, 1]);
});

test("offline and background stop fallback reads, returning compensates missed chat", async ({ app, page }) => {
  await page.clock.install();
  app.makeMessages(3);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const reads = () => app.count("list_messages_for_member") + app.count("list_messages_delta") +
    app.count("list_family_members_for_member") + app.count("list_important_notifications_for_member");
  const before = reads();
  await page.clock.fastForward(185_000);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await page.clock.fastForward(32_000);
  expect(reads()).toBe(before);
  app.makeMessages(4);
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, "onLine");
    window.dispatchEvent(new Event("online"));
  });
  await expect(page.locator("[data-message-id]")).toHaveCount(4);
});

test("navigating across member routes emits no inactive presence and keeps one reminder channel", async ({ app, page }) => {
  const presence: { currentPage?: string; isActive?: boolean }[] = [];
  await page.route("**/api/push/presence", async route => {
    presence.push(route.request().postDataJSON() ?? {});
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/me");
  await expect(page.locator('a[href="/schedule?from=me"]')).toBeVisible();
  const reminderChannels = () => app.channels.filter(c => c.topic.includes("schedule-reminder-notifier"));
  await expect.poll(() => reminderChannels().length).toBe(1);
  const initialChannel = reminderChannels()[0];

  await page.locator('a[href="/schedule?from=me"]').click();
  await expect(page).toHaveURL(/\/schedule\?from=me/);
  await expect.poll(() => presence.some(p => p.currentPage === "schedule" && p.isActive === true)).toBe(true);
  expect(reminderChannels()).toHaveLength(1);
  expect(reminderChannels()[0]).toBe(initialChannel);

  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.locator('a[href="/members?from=me"]')).toBeVisible();
  await page.locator('a[href="/members?from=me"]').click();
  await expect(page).toHaveURL(/\/members\?from=me/);
  await expect.poll(() => presence.some(p => p.currentPage === "members" && p.isActive === true)).toBe(true);
  expect(reminderChannels()).toHaveLength(1);
  expect(reminderChannels()[0]).toBe(initialChannel);
  expect(presence.filter(p => p.isActive === false)).toEqual([]);
});
