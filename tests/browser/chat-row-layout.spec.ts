import { expect, otherMemberId, session, test } from "./fixtures";

for (const [width, language] of [[360, "ja"], [390, "zh"], [430, "en"]] as const) {
  test(`message bylines keep the full time and the album target at ${width}px`, async ({ app, page }) => {
    app.makeMessages(6);
    app.members[1].nickname = "家族のメンバーFamily".repeat(6);
    for (const [i, row] of app.messages.entries()) {
      row.sender_member_id = i === 2 || i === 3 || i === 5 ? otherMemberId : session.member_id;
      row.created_at = new Date(Date.UTC(2026, 11, 1, 11, 50 + i)).toISOString();
    }
    app.messages[1].content = "https://example.invalid/" + "alonglink".repeat(13);
    app.messages[3].content = "ええ、いいですよ。\n" + "家族の予定".repeat(12);
    app.messages[4].recipient_member_id = otherMemberId;
    app.messages[5].recipient_member_id = session.member_id;
    await page.setViewportSize({ width, height: 760 });
    await page.addInitScript(lang => localStorage.setItem("family-chat:language", lang), language);
    await page.goto("/chat");
    const log = page.getByRole("log");
    const rows = log.locator("[data-message-id]");
    await expect(rows).toHaveCount(6);
    await expect(log.locator('[data-continuation="true"]')).toHaveCount(2);
    await expect(rows.nth(4).locator(".chat-whisper-label")).toContainText(app.members[1].nickname);
    await expect(rows.nth(5).locator('[data-chat-text="private"]')).toBeVisible();
    for (const size of [16, 22]) {
      await page.evaluate(px => { document.documentElement.style.fontSize = px + "px"; }, size);
      for (const [i, message] of app.messages.entries()) {
        const row = rows.nth(i);
        const meta = row.locator("a.chat-row-meta");
        await meta.scrollIntoViewIfNeeded();
        await expect(meta).toHaveAttribute("href", "/album?member=" + message.sender_member_id);
        await expect(meta.locator("time")).toHaveText(/^\d{2}:\d{2}$/);
        await expect(meta.locator("time")).toHaveAttribute("datetime", message.created_at);
        const layout = await row.evaluate(el => {
          const box = el.getBoundingClientRect();
          const link = el.querySelector("a.chat-row-meta")!.getBoundingClientRect();
          const time = el.querySelector("time")!;
          const range = document.createRange();
          range.selectNodeContents(time);
          const text = range.getBoundingClientRect();
          const bubble = el.querySelector("[data-chat-text]")!.getBoundingClientRect();
          const intersects = text.bottom > bubble.top && text.top < bubble.bottom &&
            text.right > bubble.left && text.left < bubble.right;
          return {
            target: link.height >= 44 && link.width >= 44,
            visible: text.left >= box.left + 2 && text.right <= box.right - 2 &&
              text.top >= link.top && text.bottom <= link.bottom && !intersects,
            fits: el.scrollWidth <= el.clientWidth + 1 && bubble.left >= box.left - 1 && bubble.right <= box.right + 1,
          };
        });
        expect(layout, `row ${i} at ${size}px root`).toEqual({ target: true, visible: true, fits: true });
      }
      expect(await log.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    const sender = rows.nth(2).locator("a.chat-row-meta");
    await expect(sender).toHaveAccessibleName(new RegExp(app.members[1].nickname));
    await sender.click();
    await expect(page).toHaveURL("/album?member=" + otherMemberId);
    expect(app.count("send_message")).toBe(0);
  });
}
