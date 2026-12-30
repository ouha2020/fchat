import type { Page } from "@playwright/test";
import { expect, otherMemberId, session, test, testPng } from "./fixtures";

const member = { ...session, is_admin: false, family_code: "" };
const pin = "ABCDEFGHJKLM";
const photo = { name: "synthetic.png", mimeType: "image/png", buffer: testPng };

async function guest(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("safety-guest")) return;
    sessionStorage.setItem("safety-guest", "1");
    localStorage.setItem("family-chat:browser-fixture-initialized", "1");
    localStorage.removeItem("family-chat:session");
  });
  await page.goto("/join");
}

async function pickPhoto(page: Page) {
  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "发送图片" }).click();
  await (await picker).setFiles(photo);
}

async function noSecret(page: Page) {
  expect(page.url()).not.toContain(pin);
  expect(await page.evaluate(code =>
    [sessionStorage, localStorage].every(storage => !JSON.stringify(storage).includes(code)), pin)).toBe(true);
}

async function checkNarrow(page: Page) {
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 760 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
}

test("age has no default, under 12 cannot join and changing age clears the code", async ({ page, app }) => {
  await guest(page);
  await page.getByRole("button", { name: "未满 12 岁" }).click();
  await expect(page.getByText(/暂时只向年满/)).toBeVisible();
  await expect(page.locator("#code")).toHaveCount(0);
  await expect(page.locator('button[type="submit"]')).toBeDisabled();
  await page.getByRole("button", { name: /^18/ }).click();
  await page.locator("#code").fill(session.family_code);
  await page.getByRole("button", { name: /^12/ }).click();
  await expect(page.locator("#code")).toHaveValue("");
  await page.locator("#code").fill(session.family_code);
  await expect(page.locator('button[type="submit"]')).toBeDisabled();
  await checkNarrow(page);
  expect(app.calls).not.toContain("resolve_join_family_state");
  expect(app.count("join_family_with_consent")).toBe(0);
});

test("guardian invitation is nickname bound, masked and independent of role or account recovery", async ({ page, app }) => {
  app.activeSession = member;
  await guest(page);
  const denied = app.hold("join_family_with_consent", { data: { error: "guardian_code_invalid" } });
  denied.release();
  await page.getByRole("button", { name: /^12/ }).click();
  await page.locator("#code").fill(pin);
  await page.locator("#code").press("Enter");
  await expect(page.getByText(pin)).toHaveCount(0);
  await page.locator("#nickname").fill("Test");
  await page.getByRole("radio", { name: "爸爸" }).check();
  const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/join_family_with_consent"));
  await page.locator('button[type="submit"]').click();
  expect((await sent).postDataJSON()).toMatchObject({
    p_age_band: "teen", p_policy_version: "family-safety-v1", p_family_code: pin, p_role: "father",
  });
  await expect(page.locator("#code")).toBeFocused();
  await expect(page.getByText(/请核对监护人/)).toBeVisible();
  await noSecret(page);
  await page.locator("#code").press("Enter");
  await page.locator("#nickname").fill("Teen");
  await page.locator('button[type="submit"]').click();
  await expect(page.getByRole("log")).toBeVisible();
  expect(app.count("resolve_join_family_state")).toBe(0);
  expect(app.count("join_family")).toBe(0);
  expect(app.count("join_family_with_consent")).toBe(2);
  await noSecret(page);
});

test("guardian explicitly confirms the invitation, can hide and revoke it", async ({ page, app }) => {
  await page.addInitScript(() => localStorage.setItem("family-chat:auth", JSON.stringify({
    access_token: "synthetic-owner", refresh_token: "synthetic-refresh", expires_at: Math.floor(Date.now()/1000)+3600,
    user: { id: "80000000-0000-4000-8000-000000000001", email: "fixture@example.invalid" },
  })));
  await page.goto("/me");
  const invite = page.getByRole("button", { name: /邀请 12/ });
  await invite.click();
  const issue = page.getByRole("button", { name: "同意并生成邀请码" });
  await page.locator("#guardian-name").fill("Test");
  await expect(issue).toBeDisabled();
  await page.getByRole("checkbox", { name: /监护人/ }).check();
  await issue.click();
  await expect(page.getByText(pin)).toBeVisible();
  await checkNarrow(page);
  await noSecret(page);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(page.getByText(pin)).toHaveCount(0);
  await invite.click();
  await page.getByRole("button", { name: "作废未用的邀请码" }).click();
  await expect(page.getByText(/已作废/)).toBeVisible();
  expect(app.count("guardian_invite")).toBe(2);
});

test("deletion request does not log out, withdrawal clears membership", async ({ page, app }) => {
  app.activeSession = member;
  await page.goto("/me");
  await page.getByRole("button", { name: "管理我的数据" }).click();
  await expect(page.getByRole("button", { name: /邀请 12/ })).toHaveCount(0);
  for (const name of ["申请删除我的数据", "退出家庭并停止使用"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
    if (name === "申请删除我的数据") {
      await expect(page.getByText(/已收到删除申请/)).toBeVisible();
      expect(await page.evaluate(() => !!localStorage.getItem("family-chat:session"))).toBe(true);
    }
  }
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => localStorage.getItem("family-chat:session"))).toBeNull();
  expect(app.count("member_privacy")).toBe(3);
});

test("cancelling a family photo or location never uploads or reads sensors", async ({ page, app }) => {
  app.activeSession = member;
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = () => { sessionStorage.setItem("location-read", "1"); };
  });
  await page.goto("/chat");
  await pickPhoto(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("发送这张照片吗");
  await expect(dialog).toContainText("家人都能看到");
  await dialog.getByRole("button", { name: "取消" }).click();
  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  await page.getByRole("menuitem", { name: /位置/ }).click();
  await expect(dialog).toContainText("发送当前的位置吗");
  await dialog.getByRole("button", { name: "取消" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("location-read"))).toBeNull();
  expect(app.count("/api/upload/image")).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

test("private confirmation names the only recipient before photo upload", async ({ page, app }) => {
  app.activeSession = member;
  await page.goto("/chat?whisper=" + otherMemberId);
  await expect(page.getByText("正在给 回归家人 发悄悄话")).toBeVisible();
  await pickPhoto(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("只发给「回归家人」");
  expect(app.count("/api/upload/image")).toBe(0);
  await dialog.getByRole("button", { name: "确认发送" }).click();
  await expect.poll(() => app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)?.recipient_member_id).toBe(otherMemberId);
});

test("owner member credentials alone cannot issue a guardian invitation", async ({ page, app }) => {
  await page.goto("/me");
  await page.getByRole("button", { name: /邀请 12/ }).click();
  await page.locator("#guardian-name").fill("Test");
  await page.getByRole("checkbox", { name: /监护人/ }).check();
  await page.getByRole("button", { name: "同意并生成邀请码" }).click();
  await expect(page.getByText("请先用创建家庭的邮箱账号登录")).toBeVisible();
  expect(app.count("guardian_invite")).toBe(0);
});

test("missing privacy RPC does not silently upload a photo", async ({ page, app }) => {
  app.activeSession = member;
  app.hold("member_privacy", { status: 404, data: { code: "PGRST202" } }).release();
  await page.goto("/chat");
  await pickPhoto(page);
  await expect(page.getByText(/暂时无法确认安全设置/)).toBeVisible();
  expect(app.count("/api/upload/image")).toBe(0);
  expect(app.count("send_message")).toBe(0);
});

for (const lang of ["ja", "en"] as const) {
  test(`guardian guidance and details reflow on a narrow screen in ${lang}`, async ({ page }) => {
    await page.addInitScript(language => localStorage.setItem("family-chat:language", language), lang);
    await page.goto("/me");
    await page.getByRole("button", { name: lang === "ja" ? /子どもを招待/ : /Invite a child/ }).click();
    const form = page.locator("form").filter({ has: page.locator("#guardian-name") });
    await form.locator("summary").click();
    await checkNarrow(page);
    await page.setViewportSize({ width: 360, height: 520 });
    await page.locator("#guardian-name").fill("Test");
    await page.getByRole("checkbox", { name: lang === "ja" ? /保護者/ : /guardian/ }).check();
    const submit = form.locator('button[type="submit"]');
    await submit.focus();
    await expect(submit).toBeInViewport();
    await expect(submit).toBeEnabled();
    expect(await submit.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("an ordinary member confirms a family location before sensor access and sends it once", async ({ page, app, context }) => {
  app.activeSession = member;
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 0.1, longitude: 0.1 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "发送位置", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("发送当前的位置吗");
  expect(app.count("send_message")).toBe(0);
  await dialog.getByRole("button", { name: "确认发送" }).click();
  await expect.poll(() => app.count("send_message")).toBe(1);
  expect(app.messages.at(-1)).toMatchObject({ message_type: "location", latitude: 0.1, longitude: 0.1 });
  expect(app.messages.at(-1)?.recipient_member_id ?? null).toBeNull();
});
