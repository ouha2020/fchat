import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "measure.spec.ts",
  timeout: 0,
  retries: 0,
  workers: 1,
  use: {
    browserName: "chromium",
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    launchOptions: {
      executablePath: process.env.PERF_CHROMIUM_PATH,
      args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
    },
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3101",
    cwd: process.cwd(),
    url: "http://127.0.0.1:3101",
    reuseExistingServer: false,
  },
});
