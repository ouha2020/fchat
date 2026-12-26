import { expect, openChatSearch, otherMemberId, session, test, testPng } from "./fixtures";

test("a removed whisper target cannot turn a private draft into a family message", async ({ page, app }) => {
  await page.clock.install({ time: new Date("2026-10-05T06:00:00Z") });
  await page.goto("/chat");
  const input = page.getByRole("textbox");
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "悄悄话" }).click();
  await page.getByRole("button", { name: "回归家人" }).click();
  await input.fill("合成私密草稿");

  const nextId = "20000000-0000-4000-8000-000000000003";
  const refresh = app.hold("list_family_members_for_member", { data: [
    { ...session, id: session.member_id, status: "active" },
    { ...session, id: otherMemberId, nickname: "回归家人", status: "removed" },
    { ...session, id: nextId, nickname: "另一位家人", status: "active" },
  ] });
  refresh.release();
  await page.clock.fastForward(121_000);
  await refresh.finished;
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  const send = page.getByRole("button", { name: "发送", exact: true });
  await expect(send).toBeDisabled();
  await expect(page.getByRole("button", { name: "录制语音" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "更多操作" })).toBeDisabled();
  await input.press("Enter");
  await send.evaluate((button: HTMLButtonElement) => button.click());
  await page.getByRole("button", { name: "放弃草稿" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  await expect(input).toHaveValue("合成私密草稿");
  expect(app.count("send_message")).toBe(0);
  expect(app.count("/api/push/send-message-notification")).toBe(0);
  await page.getByRole("button", { name: "重新选人" }).click();
  await page.getByRole("button", { name: "另一位家人" }).click();
  await expect(input).toHaveValue("合成私密草稿");
  await send.click();
  await expect(input).toHaveValue("");
  expect(app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)?.recipient_member_id).toBe(nextId);
});

test("invalid member link stays private until explicit exit, then family chat works", async ({ page, app }) => {
  await page.goto("/chat?whisper=unavailable");
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await expect(page).not.toHaveURL(/whisper/);
  const input = page.getByRole("textbox");
  await input.fill("公开合成消息");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(app.messages.at(-1)?.recipient_member_id).toBeNull();
});

test("a valid whisper draft requires confirmation before returning to family mode", async ({ page, app }) => {
  await page.goto("/chat?whisper=" + otherMemberId);
  const input = page.getByRole("textbox");
  await input.fill("仅给家人");
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "放弃草稿" }).click();
  await expect(input).toHaveValue("");
  await expect(page).not.toHaveURL(/whisper/);
  expect(app.count("send_message")).toBe(0);
});

test("IME selection and delayed acknowledgement preserve newer whisper edits", async ({ page, app }) => {
  await page.goto("/chat?whisper=" + otherMemberId);
  const input = page.getByRole("textbox");
  await input.fill("候选文字");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await input.press("Shift+Enter");
  await expect(input).toHaveValue("候选文字\n");
  expect(app.count("send_message")).toBe(0);

  const held = app.hold("send_message");
  await input.press("Enter");
  await held.arrived;
  await input.fill("下一句");
  held.release();
  await expect(page.getByText("候选文字", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("下一句");
  expect(app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)?.recipient_member_id).toBe(otherMemberId);
});

test("one history keyboard entry opens existing actions and never promotes whispers", async ({ page, app }) => {
  app.makeMessages(5);
  app.messages[4].recipient_member_id = otherMemberId;
  app.messages[3].deleted_at = "2026-10-01T03:00:00Z";
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: (value: string) => value === "回归消息 3" ? Promise.resolve() : Promise.reject() },
  }));
  await page.goto("/chat");
  const history = page.getByRole("log");
  const rows = history.locator("[data-message-id]");
  await expect(rows).toHaveCount(5);
  await expect(history.locator('[data-message-id][tabindex="0"]')).toHaveCount(0);
  await history.focus();
  await expect(page.locator("#chat-keyboard-help")).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "设为重要通知" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.nth(2)).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "设为重要通知" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("menuitem", { name: "复制" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("已复制")).toBeVisible();
  await expect(rows.nth(2)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.last()).toBeFocused();
  await expect(rows.last().getByRole("link", { name: /查看相册.*回归成员/ })).toBeVisible();
  expect(app.count("send_message")).toBe(0);
});

test("day breaks and private texts interrupt grouping without losing time or album access", async ({ page, app }) => {
  app.makeMessages(6);
  for (const [i, message] of app.messages.entries()) {
    message.sender_member_id = session.member_id;
    message.created_at = new Date(Date.UTC(2026, 9, i < 2 ? 1 : 2, 5, i)).toISOString();
  }
  app.messages[3].recipient_member_id = otherMemberId;
  app.messages[5].content = "长".repeat(100);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/chat");
  const log = page.getByRole("log");
  const rows = log.locator("[data-message-id]");
  await expect(rows).toHaveCount(6);
  await expect(log.locator("time")).toHaveCount(8);
  for (let i = 0; i < 6; i++) {
    const row = rows.nth(i);
    await expect(row.getByRole("link", { name: /查看相册/ })).toBeVisible();
    await expect(row.locator("time")).toHaveAttribute("datetime", app.messages[i].created_at);
    const name = row.getByText(session.nickname, { exact: true });
    expect(await name.evaluate((el) => el.closest(".sr-only") !== null)).toBe(i === 1 || i === 5);
  }
  await expect(rows.nth(3)).toContainText("回归家人");
  expect(await log.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test("multiline whisper grows within a short viewport and shrinks after clearing", async ({ page, app }) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await page.goto("/chat?whisper=" + otherMemberId);
  const draft = page.getByRole("textbox");
  await expect(page.getByRole("status").filter({ hasText: "悄悄话" })).toBeVisible();
  const initial = await draft.evaluate((node) => node.clientHeight);
  const text = "合成草稿\n".repeat(8);
  await draft.fill(text);
  await expect.poll(() => draft.evaluate((node) => node.clientHeight)).toBeGreaterThan(initial);
  expect(await draft.evaluate((node) => node.scrollHeight > node.clientHeight && node.clientHeight <= 70)).toBe(true);
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeInViewport({ ratio: 1 });
  await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(draft).toHaveValue(text);
  await draft.clear();
  await expect.poll(() => draft.evaluate((node) => node.clientHeight)).toBe(initial);
  expect(app.count("send_message")).toBe(0);
});

for (const query of ["whisper=", "whisper=" + otherMemberId + "&whisper=other"]) {
  test("ambiguous audience blocks all send paths until exit: " + query, async ({ page, app }) => {
    await page.goto("/chat?" + query);
    const input = page.getByRole("textbox");
    await expect(input).toHaveAttribute("readonly", "");
    await expect(page.getByText(/发送已暂停/)).toBeVisible();
    for (const name of ["发送", "更多操作", "录制语音"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
    }
    await input.press("Enter");
    expect(app.count("send_message")).toBe(0);
    await page.getByRole("button", { name: "退出", exact: true }).click();
    await expect(input).toBeEditable();
    await expect(page).not.toHaveURL(/whisper/);
  });
}

test("private reply never transfers an existing whisper draft to a different recipient", async ({ page, app }) => {
  const third = "20000000-0000-4000-8000-000000000003";
  app.makeMessages(2);
  app.members.push({ ...app.members[1], id: third, member_id: third, nickname: "原收件人" });
  await page.goto("/chat?whisper=" + third);
  const draft = page.getByRole("textbox", { name: /原收件人/ });
  await draft.fill("仅属于原收件人");
  for (const decision of ["取消", "放弃草稿"]) {
    await page.getByRole("log").focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "私下回复 回归家人" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("草稿仍属于原收件人");
    await dialog.getByRole("button", { name: decision, exact: true }).click();
    if (decision === "取消") {
      await expect(draft).toHaveValue("仅属于原收件人");
      expect(new URL(page.url()).searchParams.get("whisper")).toBe(third);
    }
  }
  const next = page.getByRole("textbox", { name: /回归家人/ });
  await expect(next).toHaveValue("");
  expect(app.count("send_message")).toBe(0);
  await next.fill("新收件人合成消息");
  await next.press("Enter");
  await expect(next).toHaveValue("");
  expect(app.messages.at(-1)).toMatchObject({ recipient_member_id: otherMemberId, content: "新收件人合成消息" });
});

test("removing a whisper recipient during image upload blocks publication and retry", async ({ page, app }) => {
  await page.clock.install({ time: new Date("2026-10-05T06:00:00Z") });
  await page.goto("/chat?whisper=" + otherMemberId);
  await expect(page.getByRole("textbox", { name: /回归家人/ })).toBeEditable();
  const upload = app.hold("/api/upload/image");
  await page.getByRole("button", { name: "更多操作" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "发送图片" }).click();
  await (await chooser).setFiles({
    name: "private.png", mimeType: "image/png", buffer: testPng,
  });
  await upload.arrived;
  const refresh = app.hold("list_family_members_for_member", { data: [
    { ...session, id: session.member_id, status: "active" },
  ] });
  refresh.release();
  await page.clock.fastForward(121_000);
  await refresh.finished;
  await expect(page.getByText(/发送已暂停/)).toBeVisible();
  upload.release();
  await upload.finished;
  await page.getByRole("button", { name: /上传失败/ }).click();
  expect(app.count("/api/upload/image")).toBe(1);
  expect(app.count("send_message")).toBe(0);
  expect(app.count("/api/push/send-message-notification")).toBe(0);
});

test("chat search respects IME, excludes recalled text and keeps the private composer intact", async ({ page, app }) => {
  app.makeMessages(115);
  app.messages[4].content = "ＨＯＭＥ 便签";
  app.messages[42].content = "HOME 已撤回";
  app.messages[42].deleted_at = "2026-10-02T00:00:00Z";
  await page.goto("/chat?whisper=" + otherMemberId);
  const draft = page.getByRole("textbox", { name: /回归家人/ });
  await draft.fill("保留这条草稿");
  await openChatSearch(page);
  const search = page.getByRole("search");
  const input = search.getByRole("searchbox");
  await input.fill("home");
  await expect(search.getByRole("status")).toContainText("没有匹配");
  await search.getByRole("button", { name: "加载更早消息" }).click();
  await expect(search.getByRole("status")).toHaveText("1 条结果");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await expect(search.getByRole("status")).toHaveText("1 条结果");
  await input.press("Enter");
  await expect(search.getByRole("status")).toHaveText("1 / 1");
  await expect(page.getByText("ＨＯＭＥ 便签")).toBeInViewport();
  await input.press("Escape");
  await expect(page.getByRole("button", { name: /家庭菜单/ })).toBeFocused();
  await page.getByRole("button", { name: "回到最新消息" }).click();
  await expect(page.getByText("回归消息 115", { exact: true })).toBeInViewport();
  await expect(draft).toHaveValue("保留这条草稿");
  expect(app.count("send_message")).toBe(0);
});

test("Chromium composition does not submit a whisper until the text is committed", async ({ page, app }) => {
  await page.goto("/chat?whisper=" + otherMemberId);
  const input = page.getByRole("textbox", { name: /回归家人/ });
  await input.focus();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.imeSetComposition", { text: "かぞく", selectionStart: 3, selectionEnd: 3 });
    await expect(input).toHaveValue("かぞく");
    // The IME owns the commit text. A Playwright press also injects a literal
    // newline into the textarea, so dispatch only the underlying key events.
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    await cdp.send("Input.dispatchKeyEvent", { ...enter, type: "rawKeyDown" });
    await cdp.send("Input.dispatchKeyEvent", { ...enter, type: "keyUp" });
    await expect(input).toHaveValue("かぞく");
    expect(app.count("send_message")).toBe(0);
    await cdp.send("Input.insertText", { text: "家族" });
    await expect(input).toHaveValue("家族");
    await input.press("Enter");
    await expect(input).toHaveValue("");
    expect(app.count("send_message")).toBe(1);
    expect(app.messages.at(-1)).toMatchObject({ content: "家族", recipient_member_id: otherMemberId });
  } finally {
    await cdp.detach();
  }
});
