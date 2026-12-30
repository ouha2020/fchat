import type { Page } from "@playwright/test";
import { expect, test, session, simulateDeviceLanguage } from "./fixtures";

// Compile the destination outside the guest browser. On first compilation
// webpack Fast Refresh can otherwise reload a pending sign-in instead of navigating.
test.beforeAll(async ({ request }) => {
  expect((await request.get("/chat", { timeout: 30_000 })).ok()).toBe(true);
});

async function startAsGuest(page: Page) {
  await page.addInitScript(() => {
    // Start as a guest once. A full navigation must keep a newly acquired membership.
    if (sessionStorage.getItem("guest-fixture-started")) return;
    sessionStorage.setItem("guest-fixture-started", "1");
    localStorage.setItem("family-chat:browser-fixture-initialized", "1");
    localStorage.removeItem("family-chat:session");
  });
}

async function expectFamilyPortraits(page: Page) {
  const group = page.getByRole("radiogroup");
  const portraits = group.locator('svg:has(image[href^="/welcome-home-main.webp"])');
  await expect(portraits).toHaveCount(3);
  const windows = await portraits.evaluateAll(nodes => nodes.map(node => node.getAttribute("viewBox")));
  expect(new Set(windows).size).toBe(3);
  await expect(group.locator("img")).toHaveCount(0);
}

test.describe("device language", () => {
  test.use({ locale: "ja-JP" });

  test("first visit follows the device and changing language keeps the active join form", async ({ page }) => {
    await startAsGuest(page);
    await page.goto("/");
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.locator("h1")).toHaveText("家族と、つながろう。");
    await expect(page.locator("header :is(button,select)")).toHaveCount(0);
    await page.getByRole("button", { name: "家族コードで参加", exact: true }).click();
    await page.getByRole("button", { name: /^18/ }).click();
    await page.locator("#code").fill("TESTONLY");
    await page.evaluate(() => {
      Object.defineProperty(navigator, "language", { configurable: true, value: "de-DE" });
      Object.defineProperty(navigator, "languages", { configurable: true, value: ["de-DE", "ja-JP", "zh-CN"] });
      window.dispatchEvent(new Event("languagechange"));
    });
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("button", { name: "Join with a code" })).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("h1")).toHaveText("Closer to family");
    await page.evaluate(() => {
      Object.defineProperty(navigator, "language", { configurable: true, value: "zh-Hant-TW" });
      Object.defineProperty(navigator, "languages", { configurable: true, value: ["zh-Hant-TW"] });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.locator("h1")).toHaveText("让家人更近一点");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page.locator("#code")).toHaveValue("TESTONLY");
    expect(await page.evaluate(() => localStorage.getItem("family-chat:language"))).toBeNull();
  });

  test("old choices cannot override the device on sign-in, reload, joining or public pages", async ({ page }) => {
    await startAsGuest(page);
    await page.addInitScript(() => localStorage.setItem("family-chat:language", "zh"));
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("button", { name: "ログイン", exact: true }).first()).toBeVisible();
    await page.goto("/join");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.locator("header select")).toHaveCount(0);
    await page.goto("/privacy");
    await expect(page.locator("h1")).toHaveText("プライバシーポリシー");
    await page.evaluate(() => {
      Object.defineProperty(navigator, "language", { configurable: true, value: "en-GB" });
      window.dispatchEvent(new Event("pageshow"));
    });
    await expect(page.locator("h1")).toHaveText("Privacy policy");
  });

  test("settings follows the device language without another picker or member validation", async ({ page, app }) => {
    await page.goto("/settings");
    const heading = page.locator("#settings-heading");
    await expect(heading).toHaveText("家族設定");
    await expect(page.getByRole("group", { name: "言語" })).toHaveCount(0);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "language", { configurable: true, value: "fr-FR" });
      Object.defineProperty(navigator, "languages", { configurable: true, value: ["fr-FR", "ja-JP"] });
      window.dispatchEvent(new Event("languagechange"));
    });
    await expect(heading).toHaveText("Family settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(app.count("validate_member")).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("family-chat:language"))).toBeNull();
  });
});

test.describe("unsupported device language", () => {
  test.use({ locale: "ko-KR" });

  for (const [path, title] of [["/settings", "My profile"], ["/me", "My profile"]]) {
    test("uses English from the first loading message on " + path, async ({ page, app }) => {
      const validation = app.hold("validate_member");
      await page.addInitScript(() => {
        new MutationObserver(() => {
          const loader = document.querySelector(".app-loading-screen");
          if (loader?.textContent?.match(/[\u4e00-\u9fff]/)) performance.mark("unexpected-loading-language");
        }).observe(document, { childList: true, subtree: true, characterData: true });
      });
      try {
        await page.goto(path);
        await validation.arrived;
        const loader = page.locator(".app-loading-screen");
        await expect(loader).toHaveAttribute("aria-label", "Loading…");
        const mascot = loader.locator('[data-pose="wave"] img');
        await expect(mascot).toHaveAttribute("src", /xiaoya-(poses|christmas)\.webp$/);
        await expect(mascot).toHaveJSProperty("naturalWidth", 864);
        await expect(loader.locator(".app-loading-mark svg")).toHaveCount(0);
      } finally {
        validation.release();
      }
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      expect(await page.evaluate(() => performance.getEntriesByName("unexpected-loading-language"))).toHaveLength(0);
      expect(app.count("validate_member")).toBe(1);
    });
  }

  test("unsupported languages always open in English, including after a reload", async ({ page }) => {
    await startAsGuest(page);
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("h1")).toHaveText("Closer to family");
    await page.evaluate(() => localStorage.setItem("family-chat:language", "ja"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("header select")).toHaveCount(0);
    await expect(page.locator('[aria-controls="entry-login"]')).toHaveAccessibleName("Sign in with email");
  });
});

test.describe("guest entry", () => {
  test.beforeEach(({ page }) => startAsGuest(page));

  test("first sign-in uses Auth once and member reads keep their anonymous transport", async ({ app, page }) => {
    app.makeMessages(1);
    let signIns = 0;
    let ownerReads = 0;
    let ownerAuthorized = false;
    await page.route("http://127.0.0.1:4319/auth/v1/token?grant_type=password", async route => {
      signIns++;
      await route.fulfill({ json: {
        access_token: "synthetic-owner", refresh_token: "synthetic-refresh",
        expires_in: 3600, token_type: "bearer",
        user: { id: "80000000-0000-4000-8000-000000000001", email: "owner@example.invalid" },
      } });
    });
    await page.route("http://127.0.0.1:3101/api/auth/family-code", async route => {
      ownerReads++;
      ownerAuthorized = route.request().headers().authorization === "Bearer synthetic-owner";
      await route.fulfill({ json: { status: "has_family", session } });
    });
    await page.goto("/login");
    await page.locator("#email").fill("owner@example.invalid");
    await page.locator("#password").fill("Synthetic-2026");
    expect(signIns).toBe(0);
    const post = page.waitForRequest(r => r.url().endsWith("/validate_member") && r.method() === "POST");
    await page.locator("form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
    const request = await post;
    const headers = await request.allHeaders();
    expect(headers.apikey).toBeTruthy();
    expect(headers.authorization === "Bearer " + headers.apikey).toBe(true);
    expect(headers.authorization === "Bearer synthetic-owner").toBe(false);
    expect(request.postDataJSON().p_member_id).toBe(session.member_id);
    await expect(page.locator("[data-message-id]")).toHaveCount(1);
    expect([signIns, ownerReads, ownerAuthorized]).toEqual([1, 1, true]);
  });

  test("password recovery loads on demand and submits the correct redirect once", async ({ page }) => {
    const targets: (string | null)[] = [];
    await page.route("http://127.0.0.1:4319/auth/v1/recover**", async route => {
      targets.push(new URL(route.request().url()).searchParams.get("redirect_to"));
      await route.fulfill({ json: {} });
    });
    await page.goto("/forgot-password");
    await page.locator("#email").fill("owner@example.invalid");
    expect(targets).toHaveLength(0);
    await page.locator("form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
    await expect(page.locator(".success-note")).toBeVisible();
    expect(targets).toEqual(["http://127.0.0.1:3101/reset-password"]);
  });

  test("an expired recovery callback clears the URL and never enables password updates", async ({ page }) => {
    const methods: string[] = [];
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    await page.route("http://127.0.0.1:4319/auth/v1/user**", async route => {
      methods.push(route.request().method());
      await pending;
      await route.fulfill({ status: 401, json: { message: "Expired fixture", code: "bad_jwt" } });
    });
    try {
      await page.goto("/reset-password#access_token=synthetic-expired&refresh_token=synthetic-link&expires_in=3600&token_type=bearer&type=recovery");
      await expect.poll(() => methods).toEqual(["GET"]);
      await expect(page).toHaveURL(/\/reset-password$/);
      await expect(page.locator("#password")).toBeDisabled();
    } finally {
      finish();
    }
    await expect(page.getByRole("heading", { name: "链接无效或已过期" })).toBeVisible();
    await expect(page.locator("#password")).toHaveCount(0);
    await expect(page).toHaveURL(/\/reset-password$/);
    expect(methods).toEqual(["GET"]);
  });

  test("only the isolated recovery callback can reset a password on a shared device", async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("owner-seeded")) return;
      sessionStorage.setItem("owner-seeded", "1");
      localStorage.setItem("family-chat:auth", JSON.stringify({
        access_token: "synthetic-owner", refresh_token: "synthetic-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "80000000-0000-4000-8000-000000000001", email: "owner@example.invalid" },
      }));
    });
    const calls: string[] = [];
    await page.route("http://127.0.0.1:4319/auth/v1/user**", async route => {
      const req = route.request();
      calls.push(req.method());
      expect(req.headers().authorization).toBe("Bearer synthetic-recovery");
      await route.fulfill({ json: {
        id: "80000000-0000-4000-8000-000000000002", email: "recovering@example.invalid",
      } });
    });
    const callback = "/reset-password#access_token=synthetic-recovery&refresh_token=synthetic-link&expires_in=3600&token_type=bearer&type=";
    for (const path of ["/reset-password", callback + "signup"]) {
      // Opening an email loads a new document, even when only the fragment differs.
      await page.goto("/forgot-password");
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "链接无效或已过期" })).toBeVisible();
      await expect(page.locator("#password")).toHaveCount(0);
      await expect(page).toHaveURL(/\/reset-password$/);
    }
    expect(calls).toEqual([]);

    await page.goto("/forgot-password");
    await page.goto(callback + "recovery");
    await expect(page.locator("#password")).toBeEnabled();
    await expect(page).toHaveURL(url => url.pathname === "/reset-password" && !url.hash && !url.search);
    await page.locator("#password").fill("Synthetic-2026");
    await page.locator("#confirm-password").fill("Synthetic-2026");
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    expect(calls).toEqual(["GET", "PUT"]);
    expect(await page.evaluate(() => {
      const original = JSON.parse(localStorage.getItem("family-chat:auth") || "{}");
      return original.access_token === "synthetic-owner" && !localStorage.getItem("family-chat:recovery");
    })).toBe(true);
    await page.goto("/reset-password");
    await expect(page.getByRole("heading", { name: "链接无效或已过期" })).toBeVisible();
  });

  test("the Family Chat mark renders inline and the family illustration loads once", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", request => {
      if (request.resourceType() === "image" && request.url().includes("welcome-home-main.webp")) {
        requests.push(request.url());
      }
    });
    await page.goto("/");
    const brand = page.locator("header a");
    await expect(brand).toHaveText("Family Chat");
    await expect(brand.locator('svg[aria-hidden="true"]')).toBeVisible();
    await expect(page.locator("h2 button > span:first-child svg")).toHaveCount(2);
    const image = page.locator(".welcome-family img");
    await expect(image).toHaveCount(1);
    const src = await image.evaluate(async (node: HTMLImageElement) => {
      await node.decode();
      return node.currentSrc;
    });
    expect(src).toContain("welcome-home-main.webp");
    expect(requests).toEqual([src]);
    await page.locator('[aria-controls="entry-login"]').click();
    await expect(page.locator(".welcome-family")).toHaveCount(0);
    await expect(page.locator('[data-pose="wave"]')).toBeVisible();
  });

  test("welcome copy follows language and all entry controls fit on mobile", async ({ page }) => {
    await page.goto("/");
    const controls = page.locator("main :is(a,button,select)");
    await expect(controls).toHaveCount(7);
    for (const [language, tagline, title] of [
      ["ja", "家族と、つながろう。", "ログイン"],
      ["en", "Closer to family", "Sign in with email"],
      ["zh", "让家人更近一点", "邮箱登录"],
    ]) {
      await page.evaluate(simulateDeviceLanguage, language);
      await expect(page.locator("header select")).toHaveCount(0);
      await expect(page.locator('[aria-controls="entry-login"]')).toHaveAccessibleName(title);
      await expect(page.getByText(tagline, { exact: true })).toBeVisible();
      await expect(page.locator("header a")).toHaveText("Family Chat");
      for (const [width, height] of [[360, 640], [390, 844], [430, 932], [740, 360]]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => controls.evaluateAll((items) =>
          document.documentElement.scrollWidth <= innerWidth && items.every((item) => {
            const r = item.getBoundingClientRect();
            return r.height >= 44 && r.width >= 44 && r.top >= 0 && r.bottom <= innerHeight &&
              item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          })), { message: `${language} at ${width}×${height}` }).toBe(true);
      }
    }
    await page.getByRole("button", { name: "创建新家庭" }).click();
    await expect(page).toHaveURL(/\/register$/);
  });

  test("inline entry keeps join progress, clears passwords and looks up no family before submission", async ({ page, app }) => {
    await page.goto("/");
    const login = page.getByRole("button", { name: "邮箱登录" });
    const join = page.getByRole("button", { name: "用家庭代码加入" });
    await login.click();
    await expect(login).toHaveAttribute("aria-expanded", "true");
    await page.locator("#password").fill("not-persisted");
    await join.click();
    await expect(login).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#password")).toHaveCount(0);
    await page.getByRole("button", { name: /^18/ }).click();
    await page.locator("#code").fill("testonly");
    await page.getByRole("button", { name: "继续填写" }).click();
    await expect(page.locator("#nickname")).toBeFocused();
    await page.locator("#nickname").fill("合成成员");
    await page.getByRole("radio", { name: "孩子" }).check();
    await login.click();
    await expect(page.locator("#password")).toHaveValue("");
    await join.click();
    await expect(page.locator("#nickname")).toHaveValue("合成成员");
    await expect(page.getByRole("radio", { name: "孩子" })).toBeChecked();
    await expect(page.getByText("TESTONLY", { exact: true })).toBeVisible();
    await expect(page).toHaveURL("http://127.0.0.1:3101/");
    await page.getByRole("link", { name: "返回首页" }).click();
    await expect(join).toHaveAttribute("aria-expanded", "false");
    for (const name of ["家庭聊天", "便签与日程", "隐私说明"]) {
      const button = page.getByRole("button", { name, exact: true });
      await button.click();
      await expect(page.getByRole("dialog", { name })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(button).toBeFocused();
    }
    expect(app.count("validate_member")).toBe(0);
    expect(app.count("resolve_join_family_state")).toBe(0);
    expect(app.count("join_family_with_consent")).toBe(0);
  });

  test("joining from /login can return to creator sign-in without leaking the draft in the URL", async ({ page, app }) => {
    await page.goto("/login");
    await page.locator('[aria-controls="entry-join"]').click();
    await page.getByRole("button", { name: /^18/ }).click();
    await page.locator("#code").fill("TESTONLY");
    await page.locator("#code").press("Enter");
    await page.locator("#nickname").fill("合成重名");
    await page.getByRole("radio", { name: "妈妈" }).check();
    app.hold("resolve_join_family_state", { data: [{ status: "rejoin_required" }] }).release();
    await page.getByRole("button", { name: "加入家庭", exact: true }).click();
    await page.getByRole("button", { name: "去登录", exact: true }).click();
    await expect(page).toHaveURL("http://127.0.0.1:3101/login?next=owner-rejoin");
    await expect(page.getByText("请用家庭创建者邮箱登录，恢复已有身份。")).toBeVisible();
    await expect(page.locator("#email")).toBeEditable();
    expect(app.count("join_family_with_consent")).toBe(0);
  });

  for (const language of ["ja", "en", "zh"]) {
    test(`registration, join and login reflow with larger text in ${language}`, async ({ page }) => {
      await page.addInitScript(simulateDeviceLanguage, language);
      await page.goto("/register");
      await expect(page.locator("html")).toHaveAttribute("lang", language === "zh" ? "zh-CN" : language);
      const progress = page.getByRole("progressbar");
      await expect(progress).toHaveAttribute("aria-valuenow", "1");
      await expect(progress).toHaveAttribute("aria-valuemax", "3");
      await expect(page.locator("#password")).toHaveAccessibleDescription(/8/);
      for (const path of ["/register", "/join", "details", "/login"]) {
        if (path === "/login") await page.goto(path);
        if (path === "/join") await page.locator('a[href="/join"]').click();
        if (path === "/join") {
          await expect(page.locator('button[type="submit"]')).toBeDisabled();
          await page.getByRole("button", { name: /^18/ }).click();
          await page.locator("#code").fill("TESTONLY");
        }
        await expect(page).toHaveURL(new RegExp((path === "details" ? "/join" : path) + "$"));
        const submit = page.locator('button[type="submit"]');
        await expect(submit).toBeVisible();
        for (const [width, height, font] of [[390, 844, 16], [430, 932, 16], [360, 640, 16], [360, 520, 32]]) {
          await page.setViewportSize({ width, height });
          await page.evaluate(size => {
            document.documentElement.style.fontSize = size + "px";
            window.scrollTo(0, 0);
          }, font);
          await expect.poll(() => page.evaluate(() =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll("main :is(button, a, input, select)")].every(el => {
              const r = el.getBoundingClientRect();
              return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth;
            })), { message: `${path} at ${width}px, font ${font}px` }).toBe(true);
          if (font === 16) await expect(submit).toBeInViewport({ ratio: 1 });
        }
        await submit.focus();
        await expect(submit).toBeInViewport();
        await submit.press("Enter");
        await expect(page.locator(path === "/register" || path === "/login" ? "#email" : "#nickname")).toBeFocused();
      }
      await page.locator('a[href="/"]').click();
      await expect(page).toHaveURL(/\/$/);
    });
  }

  test("role portraits fit a narrow phone and stack at double text size", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(simulateDeviceLanguage, "ja-JP");
    await page.goto("/join");
    await page.getByRole("button", { name: /^18/ }).click();
    await page.locator("#code").fill("TESTONLY");
    const artwork = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/welcome-home-main.webp");
    await page.locator("#code").press("Enter");
    expect((await artwork).ok()).toBe(true);
    const roles = page.getByRole("radio");
    await expect(roles).toHaveCount(3);
    await expectFamilyPortraits(page);
    const rows = () => roles.evaluateAll(items => new Set(items.map(el => el.getBoundingClientRect().top)).size);
    expect(await rows()).toBe(1);
    await expect(page.locator("button[type=submit]")).toBeInViewport({ ratio: 1 });
    await roles.first().check();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "ママ" })).toBeChecked();
    await expect(page.getByRole("radiogroup").locator(".role-check")).toHaveCount(1);

    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    expect(await rows()).toBe(3);
    await expect(page.getByRole("radio", { name: "ママ" })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("recovering a code with the keyboard keeps the join form and restores focus", async ({ page, app }) => {
    await page.setViewportSize({ width: 360, height: 520 });
    let requests = 0;
    await page.route("http://127.0.0.1:3101/api/auth/resend-existing-family-code", async route => {
      requests++;
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto("/join");
    await page.getByRole("button", { name: /^18/ }).click();
    const code = page.getByLabel("家庭代码", { exact: true });
    await code.fill("TESTONLY");
    await code.press("Enter");
    await page.locator("#nickname").fill("合成家人");
    const role = page.getByRole("radio", { name: "孩子" });
    const submit = page.getByRole("button", { name: "加入家庭" });
    const submitTop = await submit.evaluate(el => el.getBoundingClientRect().top + scrollY);
    await role.check();
    expect(await submit.evaluate(el => el.getBoundingClientRect().top + scrollY)).toBe(submitTop);
    await page.getByRole("button", { name: "修改", exact: true }).click();
    await expect(code).toBeFocused();
    const recovery = page.getByRole("button", { name: "找回代码" });
    await recovery.click();
    await expect(recovery).toHaveAttribute("aria-expanded", "true");
    const email = page.locator("#recover-email");
    await expect(email).toBeFocused();
    await email.fill("fixture@example.invalid");
    await email.press("Enter");
    await expect(page.locator('button[form="recover-family-code"]')).toBeDisabled();
    await expect(page.locator('button[form="recover-family-code"]')).toContainText("秒后可重试");
    await email.press("Enter");
    await page.getByRole("status").getByRole("button", { name: "家庭代码" }).click();
    await expect(recovery).toHaveAttribute("aria-expanded", "false");
    await expect(code).toBeFocused();
    await expect(code).toHaveValue("TESTONLY");
    await code.press("Enter");
    await expect(page.locator("#nickname")).toHaveValue("合成家人");
    await expect(role).toBeChecked();
    expect(requests).toBe(1);
    expect(app.count("resolve_join_family_state")).toBe(0);
    expect(app.count("join_family_with_consent")).toBe(0);
    await page.getByRole("link", { name: "返回首页" }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  for (const width of [360, 390, 430]) {
    test(`guest errors, keyboard choices and invited email guidance at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await page.getByRole("button", { name: "邮箱登录" }).click();
      for (const link of [page.locator('[aria-controls="entry-login"]'),
        page.locator('a[href="/forgot-password"]'), page.locator('[aria-controls="entry-join"]')]) {
        await expect(link).toBeVisible();
        await expect.poll(() => link.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
      }
      await page.goto("/register");
      await expect(page.getByText(/受邀邮箱/)).toBeVisible();
      await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute("content", /maximum-scale|user-scalable=no/);
      await page.getByRole("link", { name: /已有家庭代码/ }).click();
      const next = page.getByRole("button", { name: "继续填写" });
      await expect(next).toBeDisabled();
      await page.getByRole("button", { name: /^18/ }).click();
      const code = page.locator("#code");
      await code.fill("BAD!");
      await code.blur();
      await expect(next).toBeDisabled();
      await expect(code).toHaveAccessibleDescription(/6–12/);
      await expect(code).toHaveAttribute("aria-invalid", "true");
      await code.fill("TESTONLY");
      await next.click();
      const submit = page.getByRole("button", { name: "加入家庭", exact: true });
      await submit.click();
      const nickname = page.locator("#nickname");
      await expect(nickname).toBeFocused();
      await expect(nickname).toHaveAccessibleDescription("请填写昵称");
      await nickname.fill("合成家人");
      await submit.click();
      const first = page.getByRole("radio", { name: "爸爸" });
      await expect(first).toBeFocused();
      await expect(page.getByRole("radiogroup")).toHaveAccessibleDescription("请选择正确的角色");
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("radio", { name: "妈妈" })).toBeChecked();
      await expect(page.locator("form").getByRole("alert")).toHaveCount(0);
      await expect(page.getByRole("radiogroup")).toHaveAttribute("aria-invalid", "false");
      await page.keyboard.press("Tab");
      await expect(submit).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("ArrowLeft");
      await expect(first).toBeChecked();
      await page.getByRole("button", { name: "修改", exact: true }).click();
      await page.getByRole("button", { name: /找回代码/ }).click();
      await page.getByRole("button", { name: "发送代码" }).click();
      await expect(page.locator("#recover-email")).toBeFocused();
      await expect(page.locator("#recover-email")).toHaveAccessibleDescription(/请输入创建家庭/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
});

test("reduced motion keeps the confirmation dialog visible and restores focus", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/members");
  const remove = page.getByRole("button", { name: "移除", exact: true });
  await remove.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
});

test("guest keyboard flow respects IME and hides a revealed password on pagehide", async ({ page }) => {
  await startAsGuest(page);
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    const email = page.locator("#email");
    const password = page.locator("#password");
    await email.fill("synthetic@example.invalid");
    await email.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await email.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
    await expect(email).toBeFocused();
    await email.press("Enter");
    await expect(password).toBeFocused();
    await password.fill("synthetic-input");
    await page.locator('button[aria-controls="password"]').click();
    await expect(password).toHaveAttribute("type", "text");
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await expect(password).toHaveAttribute("type", "password");
    if (path === "/register") {
      await password.press("Enter");
      await expect(page.locator("#confirm-password")).toBeFocused();
    }
  }
});

test("pasting a family code normalizes full-width characters and rejects overlong text without truncation", async ({ page }) => {
  await startAsGuest(page);
  await page.goto("/join");
  await page.getByRole("button", { name: /^18/ }).click();
  const code = page.locator("#code");
  await code.focus();
  const paste = (text: string) => code.evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  await paste("TESTONLY12345");
  await expect(code).toHaveValue("");
  await expect(code).toHaveAccessibleDescription(/最多 12 位/);
  await paste("  ｔｅｓｔonly  ");
  await expect(code).toHaveValue("TESTONLY");
  expect(await code.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(true);
  await code.press("Enter");
  await expect(page.locator("#nickname")).toBeFocused();
});

test("duplicate registration offers recovery, invalid reset links recover and protected setup requires login", async ({ page }) => {
  await startAsGuest(page);
  let submissions = 0;
  await page.route("http://127.0.0.1:3101/api/auth/register", async route => {
    submissions++;
    await route.fulfill({ status: 409, json: { error: "email_registered" } });
  });
  await page.goto("/register");
  await page.locator("#email").fill("new@example.invalid");
  await page.locator("#password").fill("Synthetic-2026");
  await page.locator("#confirm-password").fill("different");
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("#confirm-password")).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "两次密码必须一致" })).toBeVisible();
  expect(submissions).toBe(0);
  await page.locator("#confirm-password").fill("Synthetic-2026");
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("#adult-consent")).toBeFocused();
  expect(submissions).toBe(0);
  await page.locator("#adult-consent").check();
  await page.locator("form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  await expect(page.locator("form").getByRole("alert")).toContainText("这个邮箱已经注册");
  expect(submissions).toBe(1);
  await expect(page.locator("form a[href='/login']")).toBeVisible();
  await page.locator("form a[href='/forgot-password']").click();
  await expect(page.locator("#email")).toBeEditable();
  await page.goto("/reset-password");
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await page.locator("a[href='/forgot-password']").click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  for (const path of ["/create-family", "/verify-family-code"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator("#email")).toBeEditable();
  }
});

test("invalid family code and duplicate identity recover before joining exactly once as a member", async ({ page, app }) => {
  await startAsGuest(page);
  app.activeSession = { ...session, is_admin: false };
  await page.goto("/join");
  const submit = page.getByRole("button", { name: "加入家庭", exact: true });
  const nickname = page.locator("#nickname");
  await page.getByRole("button", { name: /^18/ }).click();
  await page.locator("#code").fill("BADCODE");
  await page.locator("#code").press("Enter");
  await nickname.fill("合成重名");
  await page.getByRole("radio", { name: "爸爸" }).check();
  await submit.click();
  await expect(page.getByText("家庭代码不正确", { exact: true })).toBeVisible();
  expect(app.count("join_family_with_consent")).toBe(0);
  await expect(page.locator("#code")).toBeFocused();
  await page.locator("#code").fill(session.family_code);
  await page.locator("#code").press("Enter");
  await expect(nickname).toHaveValue("合成重名");
  app.hold("resolve_join_family_state", { data: [{ status: "rejoin_required" }] }).release();
  await submit.click();
  await expect(page.getByRole("button", { name: "去登录", exact: true })).toBeVisible();
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  expect(app.count("join_family_with_consent")).toBe(0);
  await page.getByRole("button", { name: "改用其他昵称" }).click();
  await expect(nickname).toBeFocused();
  await nickname.fill(session.nickname);
  const joined = page.waitForRequest(r => r.url().endsWith("/join_family_with_consent") && r.method() === "POST");
  await submit.evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  expect((await joined).postDataJSON()).toMatchObject({
    p_family_code: session.family_code, p_nickname: session.nickname, p_role: "father", p_age_band: "adult", p_policy_version: "family-safety-v1",
  });
  await expect(page.getByRole("log")).toBeVisible();
  expect(app.count("join_family_with_consent")).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("family-chat:session")!).is_admin)).toBe(false);
});

test("verified guest retries the eligibility read, then creates the household once with valid keyboard fields", async ({ page }) => {
  await startAsGuest(page);
  // Simulate only the guest's existing synthetic account. No real email or token is used.
  await page.addInitScript(() => {
    localStorage.setItem("family-chat:auth", JSON.stringify({
      access_token: "synthetic-guest", refresh_token: "synthetic-refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "80000000-0000-4000-8000-000000000001", email: "fixture@example.invalid" },
    }));
  });
  let verified = false;
  let unavailable = true;
  let creations = 0;
  const base = "http://127.0.0.1:3101/api/auth/";
  await page.route(base + "family-code", async route => {
    if (verified && unavailable) {
      await route.fulfill({ status: 503, json: { error: "unavailable" } });
    } else {
      await route.fulfill({ json: { status: verified ? "verified" : "pending" } });
    }
  });
  await page.route(base + "verify-family-code", async route => {
    verified = route.request().postDataJSON().familyCode === session.family_code;
    await route.fulfill({ status: verified ? 200 : 400, json: verified ? {} : { error: "invalid_family_code" } });
  });
  await page.route(base + "create-family", async route => {
    creations++;
    await route.fulfill({ json: { session } });
  });
  await page.goto("/verify-family-code?sent=1");
  const code = page.locator("#family-code");
  const resend = page.locator("form .btn-secondary");
  await expect(resend).toContainText("秒后可重试");
  await expect(resend).toBeDisabled();
  await expect(code).toBeEditable();
  await code.fill("badcode");
  await code.press("Enter");
  await expect(page.locator("form").getByRole("alert")).toContainText("家庭代码不正确");
  await code.fill(session.family_code);
  await code.press("Enter");
  await expect(page).toHaveURL(/\/create-family$/);
  const retry = page.getByRole("button", { name: "重试", exact: true });
  await expect(retry).toBeVisible();
  await expect(code).toBeHidden();
  expect(creations).toBe(0);
  unavailable = false;
  await retry.click();
  await code.fill(session.family_code);
  await code.press("Enter");
  await expect(page.locator("#family-name")).toBeFocused();
  await page.locator("#family-name").fill(session.family_name);
  await page.keyboard.press("Enter");
  await expect(page.locator("#nickname")).toBeFocused();
  await page.locator("#nickname").fill(session.nickname);
  await expectFamilyPortraits(page);
  await page.getByRole("radio", { name: "爸爸" }).check();
  await page.locator("#adult-consent").check();
  const created = page.waitForRequest(r => r.url() === base + "create-family");
  await page.locator("form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  expect((await created).postDataJSON()).toMatchObject({
    familyName: session.family_name, nickname: session.nickname, role: session.role, familyCode: session.family_code,
  });
  await expect(page.getByRole("log")).toBeVisible();
  expect(creations).toBe(1);
});
