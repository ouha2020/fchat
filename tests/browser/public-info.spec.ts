import type { Page } from "@playwright/test";
import { test, expect, session, simulateDeviceLanguage } from "./fixtures";

async function guest(page: Page, language = "zh") {
  await page.addInitScript(simulateDeviceLanguage, language);
  await page.addInitScript(() => {
    localStorage.setItem("family-chat:browser-fixture-initialized", "1");
    localStorage.removeItem("family-chat:session");
  });
}

async function fits(page: Page) {
  expect(await page.evaluate(() => {
    const controls = [...document.querySelectorAll<HTMLElement>("main a,main button,[role=dialog] button")];
    return document.documentElement.scrollWidth <= innerWidth && controls.every(el =>
      el.offsetWidth === 0 || (el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().height >= 40));
  })).toBe(true);
}

const labels = {
  zh: ["隐私政策", "使用条款", "联系与数据申请"],
  ja: ["プライバシーポリシー", "利用規約", "お問い合わせ"],
  en: ["Privacy policy", "Terms of use", "Contact & data requests"],
};

for (const [language, titles] of Object.entries(labels)) {
  test(`guests can read policies and contact details in ${language} without joining`, async ({ page, app }) => {
    await guest(page, language);
    for (const [index, route] of ["privacy", "terms", "support"].entries()) {
      await page.goto("/" + route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles[index]);
      await expect(page.getByRole("link", { name: "support@example.test" })).toHaveAttribute("href", "mailto:support@example.test");
      await expect(page.getByText("Synthetic operator")).toBeVisible();
      await expect(page.locator("main footer :is(button, select, [role=group])")).toHaveCount(0);
      await expect(page.locator("main footer a")).toHaveCount(2);
      await expect(page.locator("main")).not.toContainText(session.family_name);
      expect(new URL(page.url()).search).toBe("");
      for (const width of [360, 390, 430]) {
        await page.setViewportSize({ width, height: 780 });
        await fits(page);
      }
    }
    expect(app.count("validate_member")).toBe(0);
    expect(app.count("member_privacy")).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem("family-chat:session"))).toBeNull();
  });
}

test("the welcome privacy dialog opens the full policies without joining or submitting a request", async ({ page, app }) => {
  await guest(page, "ja");
  await page.setViewportSize({ width: 360, height: 540 });
  await page.goto("/");
  await page.getByRole("button", { name: "プライバシー", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await fits(page);
  await dialog.getByRole("button", { name: "規約・詳細" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.locator("main header").getByRole("link", { name: "利用規約" }).click();
  await expect(page.getByText(/自己申告/)).toBeVisible();
  await page.locator("main header").getByRole("link", { name: "お問い合わせ" }).click();
  await expect(page.getByText(/受付時点ではまだ削除されません/)).toBeVisible();
  await page.evaluate(simulateDeviceLanguage, "fr-FR");
  await expect(page.locator("h1")).toHaveText("Contact & data requests");
  expect(app.count("member_privacy")).toBe(0);
});

test("agreements remain readable from registration and joining, without losing the invitation draft", async ({ page, app }) => {
  await guest(page);
  await page.goto("/register");
  await page.locator("main summary,form summary").first().click();
  await expect(page.locator('details a[href="/terms"]')).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await page.goto("/join");
  await page.getByRole("button", { name: /^18/ }).click();
  await page.locator("#code").fill("TESTONLY");
  await page.locator("form summary").click();
  const [info] = await Promise.all([page.waitForEvent("popup"), page.locator('details a[href="/privacy"]').click()]);
  await expect(info).toHaveURL(/\/privacy$/);
  expect(await info.evaluate(() => !window.opener && !document.referrer)).toBe(true);
  await info.close();
  await expect(page.locator("#code")).toHaveValue("TESTONLY");
  expect(app.count("join_family_with_consent")).toBe(0);
  await page.goto("/forgot-password");
  await page.getByRole("link", { name: "联系与数据申请" }).click();
  await expect(page).toHaveURL(/\/support$/);
});

test("member data management links to support without filing a request", async ({ page, app }) => {
  app.activeSession = { ...session, is_admin: false, family_code: "" };
  await page.goto("/me");
  await page.getByRole("button", { name: "管理我的数据" }).click();
  await expect(page.getByRole("button", { name: "申请删除我的数据" })).toBeEnabled();
  await page.getByRole("link", { name: "联系与数据申请", exact: true }).click();
  await expect(page).toHaveURL(/\/support$/);
  await expect(page.getByText(/提交申请时不会立即删除/)).toBeVisible();
  expect(app.count("member_privacy")).toBe(1);
});

test("a slow connection cannot accept a recovery address before input handlers attach", async ({ page }) => {
  await guest(page);
  let resume!: () => void;
  const waitForScripts = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/_next/static/**/*.js*", async route => {
    await waitForScripts;
    await route.fallback();
  });
  try {
    await page.goto("/forgot-password", { waitUntil: "commit" });
    await expect(page.locator("#email")).toBeDisabled();
    await expect(page.locator("button[type=submit]")).toBeDisabled();
  } finally {
    resume();
  }
  await expect(page.locator("#email")).toBeEditable();
  await expect(page.locator("button[type=submit]")).toBeEnabled();
});

test("recovery rate limits keep the address, expose no provider details and allow support", async ({ page }) => {
  await guest(page);
  await page.route("http://127.0.0.1:4319/auth/v1/recover**", route =>
    route.fulfill({ status: 429, json: { code: "over_email_send_rate_limit", message: "private-provider-text" } }));
  await page.goto("/forgot-password");
  await page.locator("#email").fill("owner@example.invalid");
  await page.locator("button[type=submit]").click();
  await expect(page.locator(".error-note")).toHaveText("尝试次数过多，请稍后再试");
  await expect(page.locator("#email")).toHaveValue("owner@example.invalid");
  await expect(page.locator("body")).not.toContainText("private-provider-text");
  await expect(page.locator("a[href='/support']")).toBeVisible();
});

for (const [lang, cooldown] of Object.entries({ zh: /秒后可重试/, ja: /秒後に再試行/, en: /Try again in/ })) {
  test("password reset throttles retries and sends once after a cooldown in " + lang, async ({ page }) => {
    await guest(page, lang);
    await page.clock.install();
    let calls = 0;
    await page.route("http://127.0.0.1:4319/auth/v1/recover**", route => {
      calls++;
      return route.fulfill(calls === 1 ? { status: 429, json: { code: "over_email_send_rate_limit" } } : { json: {} });
    });
    await page.goto("/forgot-password");
    const email = page.locator("#email");
    const button = page.locator('button[type="submit"]');
    await email.fill("fixture@example.invalid");
    await button.click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(button).toHaveText(cooldown);
    await expect(button).toBeDisabled();
    await email.press("Enter");
    expect(calls).toBe(1);
    await page.clock.fastForward(61_000);
    await expect(button).toBeEnabled();
    await button.click();
    await expect(page.locator(".success-note")).toBeVisible();
    await expect(button).toHaveText(cooldown);
    await expect(button).toBeDisabled();
    await email.press("Enter");
    expect(calls).toBe(2);
  });
}
