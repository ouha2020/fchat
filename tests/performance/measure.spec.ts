import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { AppFixture, session } from "../browser/fixtures";

const origin = "http://127.0.0.1:3101";
const viewport = { width: 390, height: 844 };
const scenarios = ["guest", "member", "chat", "calendar",
  ...(process.env.PERF_INCLUDE_LONG === "1" ? ["long"] : [])];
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
        const direct = scenario === "chat" || scenario === "long";
        const chat = scenario === "member" || direct;
        if (scenario !== "guest") {
          app.makeMessages(1000);
          if (scenario === "long") {
            app.messages.forEach((message, i) => {
              message.content = "这是用于回归的合成家庭消息，包含会换行的文字。".repeat(1 + i % 4);
            });
          }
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
        await context.addInitScript(isChat => {
          const data = { lcp: 0, chatMounted: 0, composer: 0, chatReady: 0, longest: 0,
            tasks: [] as [number, number][], mountedElements: 0, mountedBubbles: 0 };
          Object.defineProperty(window, "__sample", { value: data });
          new PerformanceObserver(list => {
            for (const e of list.getEntries()) data.lcp = Math.round(e.startTime);
          }).observe({ type: "largest-contentful-paint", buffered: true });
          new PerformanceObserver(list => {
            for (const e of list.getEntries()) {
              data.longest = Math.max(data.longest, e.duration);
              if (isChat) data.tasks.push([e.startTime, e.startTime + e.duration]);
            }
          }).observe({ type: "longtask", buffered: true });
          if (!isChat) return;
          const observer = new MutationObserver(() => {
            if (!data.composer && document.querySelector(".native-input-bar textarea:enabled:not([readonly])")) {
              data.composer = Math.round(performance.now());
            }
            if (!data.chatMounted && document.querySelectorAll("[data-message-id]").length === 100) {
              data.chatMounted = Math.round(performance.now());
              data.mountedElements = document.getElementsByTagName("*").length;
              data.mountedBubbles = document.querySelectorAll("[data-chat-text]").length;
              requestAnimationFrame(() => requestAnimationFrame(() => { data.chatReady = Math.round(performance.now()); }));
            }
            if (data.composer && data.chatMounted) observer.disconnect();
          });
          observer.observe(document, { childList: true, subtree: true, attributeFilter: ["disabled", "readonly"] });
        }, chat);
        const path = scenario === "calendar" ? "/schedule?view=month&date=2026-10-05" : direct ? "/chat" : "/";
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
          const { chatMounted, composer, tasks, mountedElements, mountedBubbles, ...data } = (window as unknown as {
            __sample: { lcp: number; chatMounted: number; composer: number; chatReady: number; longest: number;
              tasks: [number, number][]; mountedElements: number; mountedBubbles: number };
          }).__sample;
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
          const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
          const first = entries.filter(r => r.startTime < nav.loadEventEnd && new URL(r.name).pathname !== "/icon.png");
          const sum = (rows: PerformanceResourceTiming[]) => rows.reduce((n, r) => n + r.encodedBodySize, 0);
          const rpc = (name: string) => entries.find(r => new URL(r.name).pathname === "/rest/v1/rpc/" + name);
          const validation = rpc("validate_member");
          const messages = rpc("list_messages_for_member");
          const guestRoutes = new Set(["/join", "/login", "/forgot-password"]);
          const guestRouteRequests = entries.filter(r => guestRoutes.has(new URL(r.name).pathname)).length;
          const chatRouteRequests = entries.filter(r => new URL(r.name).pathname === "/chat").length;
          const scripts = entries.filter(r => new URL(r.name).pathname.endsWith(".js"));
          // Charge only the part of a task beyond its first 50 ms that
          // intersects the requested window, even if it started earlier.
          const blocking = (from: number) => Math.round(tasks.reduce((total, [start, end]) =>
            total + Math.max(0, Math.min(data.chatReady, end) - Math.max(from, start + 50)), 0));
          const startup = data.chatReady && validation && messages ? {
            validateStartMs: Math.round(validation.startTime), validateEndMs: Math.round(validation.responseEnd),
            messagesStartMs: Math.round(messages.startTime), messagesEndMs: Math.round(messages.responseEnd),
            mountedMs: chatMounted, inputMs: composer, mountedElements, mountedBubbles,
            blockingMs: blocking(0), afterMessagesBlockingMs: blocking(messages.responseEnd),
            readyJsBytes: sum(scripts.filter(r => r.responseEnd <= data.chatReady)),
          } : undefined;
          return { ...data, startup, guestRouteRequests, chatRouteRequests, sampledJsBytes: sum(scripts),
            fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
            firstBytes: nav.encodedBodySize + sum(first), jsBytes: sum(first.filter(r => new URL(r.name).pathname.endsWith(".js"))),
            resources: entries.length, elements: document.getElementsByTagName("*").length };
        });
        expect(errors + app.unexpected.length).toBe(0);
        if (scenario === "guest") expect(app.count("validate_member")).toBe(0);
        if (scenario === "member") expect(metrics.guestRouteRequests).toBe(0);
        if (chat) {
          expect(metrics.chatReady).toBeGreaterThan(0);
          expect(metrics.startup?.inputMs).toBeGreaterThan(0);
          await expect(page.locator("[data-message-id]").last().locator("[data-chat-text]")).toBeInViewport();
          expect(metrics.startup?.messagesStartMs).toBeGreaterThanOrEqual(metrics.startup!.validateEndMs);
          expect([...reads].map(name => app.count(name))).toEqual([1, 1, 1, 1, 1]);
        }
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
