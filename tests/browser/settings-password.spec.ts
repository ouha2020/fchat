import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function openPasswordDialog(page: Page) {
  const owner = { id: "80000000-0000-4000-8000-000000000001", email: "owner@example.invalid" };
  await page.addInitScript((user) => {
    if (location.pathname !== "/settings") return;
    localStorage.setItem("family-chat:auth", JSON.stringify({
      access_token: "synthetic-owner", refresh_token: "synthetic-refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
  }, owner);
  await page.goto("/settings");
  await page.getByRole("button", { name: "修改密码", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "修改密码" });
  const password = dialog.getByLabel("新密码", { exact: true });
  const confirm = dialog.getByLabel("确认新密码", { exact: true });
  await expect(password).toBeFocused();
  return { dialog, password, confirm, owner, submit: dialog.getByRole("button", { name: "更新密码" }) };
}

const auth = "http://127.0.0.1:4319/auth/v1";

test("opening the password dialog still requires an admin and a signed-in owner account", async ({ page, app }) => {
  const change = page.getByRole("button", { name: "修改密码", exact: true });
  await page.goto("/settings");
  await change.click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  app.activeSession = { ...app.activeSession, is_admin: false };
  await page.goto("/settings");
  await expect(page.getByText(/身份保存在此浏览器中/)).toBeVisible();
  await expect(change).toHaveCount(0);
});

test("password update waits for one response, allows cancellation after failure and clears the draft on close", async ({ page }) => {
  const { dialog, password, confirm } = await openPasswordDialog(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let attempts = 0;
  await page.route(auth + "/user", async route => {
    attempts++;
    await pending;
    await route.fulfill({ status: 503, json: { message: "unavailable" } });
  });
  await password.fill("Synthetic-A");
  await confirm.fill("Synthetic-A");
  const cancel = dialog.getByRole("button", { name: "取消" });
  await dialog.locator("form").evaluate((form: HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  try {
    await expect.poll(() => attempts).toBe(1);
    await expect(dialog.getByRole("button", { name: "更新中…" })).toBeDisabled();
    await expect(password).toBeDisabled();
    await expect(confirm).toBeDisabled();
    await expect(cancel).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.mouse.click(8, 8);
    await expect(dialog).toBeVisible();
  } finally {
    release();
  }
  await expect(dialog.getByRole("alert")).toHaveText("操作失败，请稍后重试");
  await expect(password).toHaveValue("Synthetic-A");
  await expect(confirm).toHaveValue("Synthetic-A");
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "修改密码", exact: true }).click();
  await expect(password).toHaveValue("");
  await expect(confirm).toHaveValue("");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings$/);
  expect(attempts).toBe(1);
});

for (const width of [360, 390, 430]) {
  test(`settings password rejection stays in the same dialog and allows retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 520 });
    const { dialog, password, confirm, submit, owner } = await openPasswordDialog(page);
    let attempts = 0;
    let signOuts = 0;
    await page.route(auth + "/user", async (route) => {
      expect(route.request().method()).toBe("PUT");
      attempts++;
      if (attempts === 1) {
        await route.fulfill({ status: 422, json: { message: "New password must be different" } });
      } else {
        await route.fulfill({ json: owner });
      }
    });
    await page.route(auth + "/logout**", async (route) => {
      signOuts++;
      await route.fulfill({ status: 204 });
    });
    await password.fill("short");
    await confirm.fill("short");
    await submit.click();
    await expect(password).toHaveAccessibleDescription("密码至少 8 位");
    await password.fill("Synthetic-A");
    await submit.click();
    await expect(confirm).toHaveAccessibleDescription("两次密码必须一致");
    await expect(confirm).toBeFocused();
    expect(attempts).toBe(0);

    await confirm.fill("Synthetic-A");
    const initialForm = await dialog.locator("form").elementHandle();
    await confirm.press("Enter");
    await expect(dialog.getByRole("alert")).toHaveText("密码不符合要求，请检查后重试");
    expect(await initialForm.evaluate(form => form.isConnected)).toBe(true);
    await expect(password).toBeFocused();
    await expect(password).toHaveAccessibleDescription("密码不符合要求，请检查后重试");
    await expect(password).toHaveValue("Synthetic-A");
    await expect(confirm).toHaveValue("Synthetic-A");
    await expect(password).toHaveAttribute("type", "password");
    await expect(page).toHaveURL(/\/settings$/);
    expect(signOuts).toBe(0);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth &&
      el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().top >= 0)).toBe(true);

    await password.fill("Synthetic-B");
    await expect(password).not.toHaveAttribute("aria-invalid", "true");
    await confirm.fill("Synthetic-B");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(submit).toBeInViewport({ ratio: 1 });
    await submit.click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expect(dialog).toHaveCount(0);
    expect(attempts).toBe(2);
    expect(signOuts).toBe(1);
  });
}
