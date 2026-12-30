import { test, expect } from "@playwright/test";

test("the offline page reloads without Next.js hydration", async ({ page, baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:3101");
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL || url.pathname.startsWith("/_next/") || request.method() === "HEAD") {
      return route.abort();
    }
    return route.continue();
  });
  const script = page.waitForResponse(r => r.url().endsWith("/offline-reload.js"));
  await page.goto("/offline");
  expect((await script).ok()).toBe(true);
  const reload = page.waitForRequest(r => r.isNavigationRequest() && r.url().endsWith("/offline"));
  await page.locator("#offline-reload").click();
  await reload;
});

// Only synthetic, unauthenticated requests to Playwright's isolated web server.
// These requests stop before any provider calls. Refuse redirects off the server.
test("family pages omit referrers and private API responses opt out of caching", async ({ request, baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:3101");
  const page = await request.get("/chat", { maxRedirects: 0 });
  expect(page.status()).toBe(200);
  expect(page.headers()["referrer-policy"]).toBe("no-referrer");
  expect(page.headers()["x-content-type-options"]).toBe("nosniff");
  expect(page.headers()["x-frame-options"]).toBe("DENY");
  for (const policy of [
    "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
    "script-src-attr 'none'", "worker-src 'self' blob:",
  ]) {
    expect(page.headers()["content-security-policy"]).toContain(policy);
  }
  expect(page.headers()["permissions-policy"]).toContain("microphone=(self)");
  expect(page.headers()["permissions-policy"]).toContain("geolocation=(self)");
  for (const path of ["flush-reminders", "retry-reminders"]) {
    const res = await request.get("/api/schedule/" + path, { maxRedirects: 0 });
    expect(res.status()).toBe(405);
  }
  for (const [path, method, status] of [
    ["/api/admin/session", "GET", 401],
    ["/api/media/sign", "POST", 400],
    ["/api/push/diagnostics", "POST", 401],
  ] as const) {
    const response = await request.fetch(path, {
      method, maxRedirects: 0, data: method === "POST" ? {} : undefined,
    });
    expect(response.status(), path).toBe(status);
    expect(response.headers()["cache-control"], path).toContain("no-store");
    expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
  }
});
