import { expect, session, test, testPng } from "./fixtures";

test("cold album batches signing after native cache misses and reuses its grid observer", async ({ app, page, request }) => {
  // A first dev compilation of /chat can force Fast Refresh to reload /album
  // and destroy the document being measured. Compile only the return route
  // through a separate HTTP client. The browser and its media cache stay cold.
  expect((await request.get("/chat")).ok()).toBe(true);
  app.album = Array.from({ length: 48 }, (_, index) => ({
    id: String(index + 1), owner_member_id: session.member_id, source_message_id: null,
    image_ref: `storage://chat-images/family/${session.family_id}/${index}.png`,
    created_at: new Date(Date.UTC(2026, 10, index % 2 + 1, 12)).toISOString(),
  }));
  await page.addInitScript(() => {
    const stats = { created: 0, disconnected: 0 };
    Object.assign(window, { albumStats: stats });
    window.IntersectionObserver = class extends IntersectionObserver {
      private album: boolean;
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(callback, options);
        this.album = options?.rootMargin === "180px 0px";
        if (this.album) stats.created++;
      }
      disconnect() {
        if (this.album) stats.disconnected++;
        super.disconnect();
      }
    };
  });
  const stats = () => page.evaluate(() => Reflect.get(window, "albumStats"));
  const batches: number[] = [];
  const downloads = new Set<number>();
  await page.route("**/api/media/sign", async route => {
    const body = route.request().postDataJSON();
    const items: { ref: string }[] = body.items ?? [body];
    batches.push(items.length);
    const results = items.map(({ ref }) => {
      const id = app.album.findIndex(row => row.image_ref === ref);
      return { url: id >= 0 ? `http://127.0.0.1:3101/fixture.png?photo=${id}` : null };
    });
    // Independent native cache reads complete in different browser tasks.
    await new Promise(resolve => setTimeout(resolve, 100));
    await route.fulfill({ json: body.items ? { results } : results[0] });
  });
  await page.route("**/fixture.png?photo=*", async route => {
    downloads.add(Number(new URL(route.request().url()).searchParams.get("photo")));
    await route.fulfill({ contentType: "image/png", body: testPng });
  });
  await page.goto("/album");
  const tiles = page.locator("button.aspect-square");
  await expect(tiles).toHaveCount(48);
  for (const position of [0, 10, 20, 30, 40, 47]) {
    await tiles.nth(position).scrollIntoViewIfNeeded();
    await expect.poll(() => tiles.evaluateAll(buttons => buttons.every(button => {
      const rect = button.getBoundingClientRect();
      return rect.bottom < 0 || rect.top > innerHeight || !!button.querySelector("img");
    }))).toBe(true);
  }
  await expect.poll(() => downloads.size).toBe(48);
  expect(batches.reduce((sum, count) => sum + count, 0)).toBe(48);
  expect(Math.max(...batches)).toBeLessThanOrEqual(20);
  expect(batches.length).toBeLessThanOrEqual(24);
  await page.getByRole("button", { name: "日历生活", exact: true }).click();
  await page.locator('button[data-album-tile^="cover-"][aria-pressed="false"]').first().click();
  await expect(page.locator('[data-album-tile^="cover-"] img').first()).toBeVisible();
  expect(await stats()).toEqual({ created: 1, disconnected: 0 });
  await page.locator('.family-dock a[href="/chat"]').click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect.poll(stats).toEqual({ created: 1, disconnected: 1 });
});

test("album releases oversized idle blobs and revokes retained images on cross-tab logout", async ({ app, page, context }) => {
  app.album = [1, 2].map(i => ({
    id: String(i), owner_member_id: session.member_id, source_message_id: null,
    image_ref: `storage://chat-images/family/${session.family_id}/large-${i}.png`,
    created_at: new Date().toISOString(),
  }));
  await page.addInitScript(() => {
    // Model two 9 MiB encoded images without allocating large fixtures.
    const size = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!.get!;
    Object.defineProperty(Blob.prototype, "size", {
      get(this: Blob) { return this.type === "image/png" ? 9 * 1024 * 1024 : size.call(this); },
    });
    const live = new Set<string>();
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = source => {
      const url = create(source);
      if (source instanceof Blob && source.type === "image/png") live.add(url);
      return url;
    };
    URL.revokeObjectURL = url => { live.delete(url); revoke(url); };
    Object.assign(window, { countImages: () => live.size });
  });
  const count = () => page.evaluate(() => Reflect.get(window, "countImages")());
  await page.goto("/album?from=me");
  await expect(page.locator("button.aspect-square img")).toHaveCount(2);
  expect(await count()).toBe(2);
  await page.locator("a[data-page-back]").click();
  await expect(page).toHaveURL(/\/me$/);
  await expect.poll(count).toBe(1);
  const other = await context.newPage();
  await other.goto("/fixture-cache.html");
  await other.evaluate(() => localStorage.removeItem("family-chat:session"));
  await expect.poll(count).toBe(0);
});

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
  expect(await thumbs.evaluateAll(tiles => tiles.some(tile =>
    tile.getAnimations({ subtree: true }).some(a => a.effect?.getTiming().iterations === Infinity)
  ))).toBe(false);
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

test("large decoded photos keep active previews and release idle URLs even for tiny encoded files", async ({ app, page }) => {
  app.album = Array.from({ length: 6 }, (_, i) => ({
    id: String(i), owner_member_id: session.member_id, source_message_id: null,
    image_ref: `storage://chat-images/family/${session.family_id}/pixels-${i}.png`,
    created_at: new Date().toISOString(),
  }));
  await page.goto("/fixture-cache.html");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2048;
    canvas.height = 1536;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#178950";
    ctx.fillRect(0, 0, 2048, 1536);
    return canvas.toDataURL().split(",")[1];
  });
  const image = Buffer.from(png, "base64");
  expect(image.byteLength).toBeLessThan(100_000);
  await page.route("**/fixture.png", route => route.fulfill({ contentType: "image/png", body: image }));
  await page.addInitScript(() => {
    const live = new Set<string>();
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = source => {
      const url = create(source);
      if (source instanceof Blob && source.type === "image/png") live.add(url);
      return url;
    };
    URL.revokeObjectURL = url => { live.delete(url); revoke(url); };
    Object.assign(window, { countLargeImages: () => live.size });
  });
  const live = () => page.evaluate(() => Reflect.get(window, "countLargeImages")());
  await page.goto("/album?from=me");
  const tiles = page.locator("button.aspect-square img");
  await expect(tiles).toHaveCount(6);
  await tiles.evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
  expect(await live()).toBe(6);
  await tiles.first().click();
  await expect(page.getByRole("dialog").locator("img").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tiles.first()).toBeVisible();
  await page.locator("a[data-page-back]").click();
  await expect(page).toHaveURL(/\/me$/);
  // At 12 MiB per image only two inactive URLs fit within the 32 MiB budget.
  await expect.poll(live).toBeLessThanOrEqual(2);
});
