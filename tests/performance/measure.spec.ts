import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { AppFixture, session } from "../browser/fixtures";

const origin = "http://127.0.0.1:3101";
const viewport = { width: 390, height: 844 };
const scenarios = ["guest", "member", "chat", "calendar"] as const;
const delay = 100;
const reads = new Set(["validate_member", "list_messages_for_member", "list_family_members_for_member",
  "list_important_notifications_for_member", "list_assistant_action_cards_for_member"]);

test("sample local production with synthetic identities", async ({ browser }) => {
  const samples: object[] = [];
  const count = Number(process.env.PERF_SAMPLES ?? 5);
  const conditions = { viewport, dpr: 2, cpu: 4, guestMbps: 4, guestLatencyMs: 100,
    startupRpcDelayMs: delay, serviceWorkers: false, warmups: 1 };
  for (let iteration = -1; iteration < count; iteration++) {
    for (const scenario of scenarios) {
      const context = await browser.newContext({
        viewport, deviceScaleFactor: conditions.dpr, serviceWorkers: "block", isMobile: true,
        hasTouch: true, locale: "zh-CN", timezoneId: "Asia/Tokyo",
      });
      try {
        const app = new AppFixture();
        const chat = scenario === "member" || scenario === "chat";
        if (scenario !== "guest") {
          app.makeMessages(1000);
          await context.addInitScript(local => {
            if (location.origin !== "http://127.0.0.1:3101") return;
            localStorage.setItem("family-chat:session", JSON.stringify(local));
            localStorage.setItem("family-chat:language", "zh");
          }, session);
        }
        await context.route("**/*", async route => {
          const req = route.request();
          if (chat && req.method() === "POST" && reads.has(new URL(req.url()).pathname.split("/").pop() ?? "")) {
            await new Promise(resolve => setTimeout(resolve, delay));
          }
          return app.route(route);
        });
        await context.routeWebSocket("**/*", socket => {
          if (new URL(socket.url()).origin === "ws://127.0.0.1:4319") app.socket(socket);
          else void socket.close();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(25_000);
        let errors = 0;
        page.on("pageerror", () => { errors++; });
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: conditions.cpu });
        if (scenario === "guest") {
          await cdp.send("Network.enable");
          await cdp.send("Network.emulateNetworkConditions", {
            offline: false, latency: conditions.guestLatencyMs, downloadThroughput: 500000,
            uploadThroughput: 187500, connectionType: "cellular4g",
          });
        }
        await context.addInitScript(() => {
          const data = { lcp: 0, chatReady: 0, longest: 0 };
          Object.defineProperty(window, "__sample", { value: data });
          new PerformanceObserver(list => {
            for (const e of list.getEntries()) data.lcp = Math.round(e.startTime);
          }).observe({ type: "largest-contentful-paint", buffered: true });
          new PerformanceObserver(list => {
            for (const e of list.getEntries()) data.longest = Math.max(data.longest, e.duration);
          }).observe({ type: "longtask", buffered: true });
          const observer = new MutationObserver(() => {
            if (document.querySelectorAll("[data-message-id]").length !== 100) return;
            observer.disconnect();
            requestAnimationFrame(() => requestAnimationFrame(() => { data.chatReady = Math.round(performance.now()); }));
          });
          observer.observe(document, { childList: true, subtree: true });
        });
        const path = scenario === "calendar" ? "/schedule?view=month&date=2026-10-05" : scenario === "chat" ? "/chat" : "/";
        await page.goto(origin + path, { waitUntil: "commit" });
        if (chat) {
          await expect(page.locator("[data-message-id]")).toHaveCount(100, { timeout: 20000 });
          await expect(page.getByRole("textbox").first()).toBeEditable();
        } else if (scenario === "calendar") {
          await page.getByText("回归日程 A", { exact: true }).first().waitFor();
        } else {
          await page.locator(".welcome-family img").evaluate(img => (img as HTMLImageElement).decode());
          await page.waitForLoadState("load");
        }
        const visible = await page.evaluate(() => Math.round(performance.now()));
        await page.waitForTimeout(scenario === "guest" ? 1350 : 650);
        const metrics = await page.evaluate(() => {
          const data = (window as unknown as { __sample: { lcp: number; chatReady: number; longest: number } }).__sample;
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
          const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
          const first = entries.filter(r => r.startTime < nav.loadEventEnd && new URL(r.name).pathname !== "/icon.png");
          const sum = (rows: PerformanceResourceTiming[]) => rows.reduce((n, r) => n + r.encodedBodySize, 0);
          return { ...data, fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
            firstBytes: nav.encodedBodySize + sum(first), jsBytes: sum(first.filter(r => new URL(r.name).pathname.endsWith(".js"))),
            resources: entries.length, elements: document.getElementsByTagName("*").length };
        });
        expect(errors + app.unexpected.length).toBe(0);
        if (chat) expect(metrics.chatReady).toBeGreaterThan(0);
        if (iteration >= 0) samples.push({ scenario, iteration, ...metrics,
          readyMs: chat ? metrics.chatReady : visible, requests: app.calls.length,
          initialReads: [...reads].map(name => app.count(name)), channels: app.channels.length });
      } catch {
        samples.push({ scenario, iteration, failed: true });
      } finally {
        await context.close();
        writeFileSync("samples.json", JSON.stringify({ browser: browser.version(), conditions, samples }));
      }
    }
  }
});
