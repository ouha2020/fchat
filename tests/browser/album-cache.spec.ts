import { expect, session, test, testPng } from "./fixtures";

test("album bounds offscreen signing, refreshes expired storage once and shares a repeated image", async ({ app, page }) => {
  app.album = Array.from({ length: 60 }, (_, index) => ({
    id: String(index), owner_member_id: session.member_id, source_message_id: null,
    image_ref: `storage://chat-images/family/${session.family_id}/${Math.max(1, index)}.png`,
    created_at: new Date().toISOString(),
  }));
  let signs = 0, downloads = 0;
  await page.route("**/api/media/sign", async route => {
    const first = route.request().postDataJSON().ref === app.album[0].image_ref;
    if (first) signs++;
    await route.fulfill({ json: { url: "http://127.0.0.1:3101/" + (first ? "expired.png" : "fixture.png") } });
  });
  await page.route("**/expired.png", async route => {
    downloads++;
    if (downloads === 1) await route.fulfill({ status: 403 });
    else await route.fulfill({ contentType: "image/png", body: testPng });
  });
  await page.goto("/album");
  const thumbs = page.locator("button.aspect-square");
  await expect(thumbs).toHaveCount(60);
  await expect(thumbs.nth(1).locator("img")).toBeVisible();
  await expect(thumbs.last().locator("img")).toHaveCount(0);
  await thumbs.first().click();
  await expect(page.getByRole("dialog").locator("img")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(signs).toBe(2);
  expect(downloads).toBe(2);
  await thumbs.last().scrollIntoViewIfNeeded();
  await expect(thumbs.last().locator("img")).toBeVisible();
  await expect(thumbs.first().locator("img")).toHaveCount(0);
});
