import { test, expect, session } from "./fixtures";

test("offline cold entry waits for a visible reconnect and a fresh check before showing a cached thread", async ({ app, page }) => {
  app.makeMessages(120);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(100);
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { configurable: true, value: false }));
  const check = app.hold("validate_member");
  const mid = app.messages[0].id;
  const reads = () => ["validate_member", "list_messages_for_member", "get_message_for_member"].map(k => app.count(k));
  try {
    await page.goto("/chat?mid=" + mid);
    await expect(page.locator('section[role="alert"]')).toContainText("当前离线");
    expect(reads()).toEqual([1, 1, 0]);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      Reflect.deleteProperty(navigator, "onLine");
      window.dispatchEvent(new Event("online"));
    });
    await expect(page.locator("[data-message-id]")).toHaveCount(0);
    expect(reads()).toEqual([1, 1, 0]);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("pageshow"));
    });
    await check.arrived;
    await expect(page.locator("[data-message-id]")).toHaveCount(0);
    expect(reads()).toEqual([2, 1, 0]);
  } finally {
    check.release();
  }
  await expect(page.locator(`[data-message-id="${mid}"]`)).toBeInViewport();
  await expect(page.getByRole("textbox").first()).toBeEditable();
  expect(reads()).toEqual([2, 2, 1]);
});

test("a reconnect racing a temporary validation failure retries once and stops at expiry", async ({ app, page }) => {
  const first = app.hold("validate_member", { status: 400, data: { message: "network" } });
  app.hold("validate_member", { data: [] }).release();
  try {
    await page.goto("/chat");
    await first.arrived;
    // The early document check can arrive before hydration. Trigger the
    // reconnect during the mounted page's restore, while the RPC is held.
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--chat-viewport-height") !== "");
    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
    });
  } finally { first.release(); }
  await expect.poll(() => app.count("validate_member")).toBe(2);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("family-chat:session"))).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("[data-message-id]")).toHaveCount(0);
  expect(app.count("validate_member")).toBe(2);
  expect(app.count("list_messages_for_member")).toBe(0);
});

for (const size of [0, 3]) {
  test(`a failed initial list recovers on reconnect with ${size} messages`, async ({ app, page }) => {
    app.makeMessages(size);
    app.hold("list_messages_for_member", { status: 400, data: { message: "unavailable" } }).release();
    await page.goto("/chat");
    await expect(page.locator('section[role="alert"]')).toContainText("聊天加载失败");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByRole("textbox").first()).toBeEditable();
    await expect(page.locator("[data-message-id]")).toHaveCount(size);
    expect(app.count("list_messages_for_member")).toBe(2);
    expect(app.count("validate_member")).toBe(1);
  });
}

test("invalid notification identifiers do not trigger target lookups or a second sync", async ({ app, page }) => {
  app.makeMessages(5);
  await page.goto("/chat?mid=invalid");
  await expect(page.locator("[data-message-id]")).toHaveCount(5);
  expect(app.count("get_message_for_member")).toBe(0);
  expect(app.count("list_messages_for_member")).toBe(1);
});

test("a healthy message channel halves idle polling without reloading unchanged cards or missing edits", async ({ app, page }) => {
  await page.clock.install({ time: new Date("2026-10-02T00:00:00Z") });
  app.makeMessages(3);
  const card = app.messages[2];
  Object.assign(card, { message_type: "system", system_event_type: "assistant_card_created",
    recipient_member_id: session.member_id,
    system_event_payload: { actor_type: "assistant", card_id: "fixture", status: "pending" } });
  const cards = () => app.count("list_assistant_action_cards_for_member");
  const deltas = () => app.count("list_messages_after_seq");
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect.poll(() => app.channels.some(c => c.topic.includes("message_events:"))).toBe(true);
  await page.clock.fastForward(16_000);
  await page.clock.fastForward(15_000);
  await expect.poll(deltas).toBe(1);
  await expect.poll(cards).toBe(2);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(cards()).toBe(2);
  card.system_event_type = "assistant_card_confirmed";
  card.updated_at = "2026-10-02T00:00:10Z";
  app.messageEvent(card.id);
  await expect.poll(() => app.count("get_messages_by_ids_for_member")).toBe(1);
  await expect.poll(cards).toBe(3);
  await page.clock.fastForward(151_000);
  await expect.poll(() => app.count("list_messages_for_member")).toBe(2);
});

test("a closed message channel compensates immediately and restores the 15 second fallback", async ({ app, page }) => {
  await page.clock.install({ time: new Date("2026-10-02T00:00:00Z") });
  app.makeMessages(3);
  await page.goto("/chat");
  await expect(page.locator("[data-message-id]")).toHaveCount(3);
  await expect.poll(() => app.channels.some(c => c.topic.includes("message_events:"))).toBe(true);
  const channel = app.channels.find(c => c.topic.includes("message_events:"))!;
  const { joinRef, topic } = channel;
  channel.socket.send(JSON.stringify(channel.array ? [joinRef, null, topic, "phx_close", {}] :
    { join_ref: joinRef, ref: null, topic, event: "phx_close", payload: {} }));
  await expect.poll(() => app.count("list_messages_after_seq")).toBe(1);
  app.makeMessages(4);
  await page.clock.fastForward(16_000);
  await expect(page.locator("[data-message-id]")).toHaveCount(4);
  expect(app.count("list_messages_after_seq")).toBe(2);
});

test("foreground reads share an outstanding list but explicit refresh supersedes it", async ({ app, page }) => {
  app.makeMessages(2);
  const name = "list_family_members_for_member";
  const gate = app.hold(name);
  try {
    await page.goto("/chat");
    await gate.arrived;
    await expect(page.locator("[data-message-id]")).toHaveCount(2);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => app.count("list_important_notifications_for_member")).toBe(2);
    expect(app.count(name)).toBe(1);
    app.members[1].status = "removed";
    await page.getByRole("button", { name: /家庭菜单/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "刷新", exact: true }).click();
    await expect(page.locator(".chat-refresh-status")).toHaveText("刷新成功");
    expect(app.count(name)).toBe(2);
  } finally {
    gate.release();
  }
  await gate.finished;
  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /悄悄话/ })).toBeDisabled();
});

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
  await expect(page.locator("#settings-heading")).toBeVisible();
  expect(states).not.toContain("settings+");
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

test("a late first pageshow does not repeat chat reads but a back-forward restore does", async ({ page, app }) => {
  await page.clock.install();
  app.makeMessages(5);
  await page.goto("/chat?mid=" + app.messages[2].id);
  await expect(page.locator("[data-message-id]")).toHaveCount(5);
  await expect(page.getByRole("log")).not.toHaveAttribute("aria-busy", "true");
  const metadata = () => ["list_family_members_for_member", "list_important_notifications_for_member",
    "list_assistant_action_cards_for_member", "get_message_for_member"].map(name => app.count(name));
  await expect.poll(metadata).toEqual([1, 1, 1, 1]);
  const show = async (persisted: boolean) => {
    await page.evaluate(value => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: value })), persisted);
    await page.clock.runFor(250);
  };
  await show(false);
  expect(metadata()).toEqual([1, 1, 1, 1]);
  expect(app.count("list_messages_for_member")).toBe(1);
  await show(true);
  await expect.poll(metadata).toEqual([2, 2, 2, 2]);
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
  await expect(page.locator("#settings-heading")).toBeVisible();
  const reminderChannels = () => app.channels.filter(c => c.topic.includes("schedule-reminder-notifier"));
  await expect.poll(() => reminderChannels().length).toBe(1);
  const initialChannel = reminderChannels()[0];

  await page.locator('.family-dock a[href="/chat"]').click();
  await expect(page.getByRole("log")).toBeVisible();
  await page.locator('.chat-scene .chat-dock a[href="/schedule"]').click();
  await expect(page).toHaveURL(/\/schedule/);
  await expect.poll(() => presence.some(p => p.currentPage === "schedule" && p.isActive === true)).toBe(true);
  expect(reminderChannels()).toHaveLength(1);
  expect(reminderChannels()[0]).toBe(initialChannel);

  await page.goBack();
  await expect(page).toHaveURL(/\/chat$/);
  await page.locator(".chat-family-trigger").click();
  await page.getByRole("dialog").locator('a[href="/members"]').click();
  await expect(page).toHaveURL(/\/members$/);
  await expect.poll(() => presence.some(p => p.currentPage === "members" && p.isActive === true)).toBe(true);
  expect(reminderChannels()).toHaveLength(1);
  expect(reminderChannels()[0]).toBe(initialChannel);
  expect(presence.filter(p => p.isActive === false)).toEqual([]);
});
