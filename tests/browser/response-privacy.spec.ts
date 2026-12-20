import { test, expect } from "@playwright/test";

// Only synthetic, unauthenticated requests to Playwright's isolated web server.
// These requests stop before any provider calls. Refuse redirects off the server.
test("family pages omit referrers and private API responses opt out of caching", async ({ request, baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:3101");
  const page = await request.get("/chat", { maxRedirects: 0 });
  expect(page.status()).toBe(200);
  expect(page.headers()["referrer-policy"]).toBe("no-referrer");
  expect(page.headers()["x-content-type-options"]).toBe("nosniff");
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
