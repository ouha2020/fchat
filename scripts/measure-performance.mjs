import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const count = Number(process.argv[2] ?? 5);
if (!Number.isInteger(count) || count < 1 || count > 30) throw Error("Expected 1–30 samples");
if (process.argv.length > 4 || (process.argv[3] && process.argv[3] !== "--long")) {
  throw Error("Usage: npm run --silent perf:local -- 5 [--long]");
}
const cwd = mkdtempSync(join(tmpdir(), "hometree-perf-"));
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  PLAYWRIGHT_CHANNEL: process.env.PLAYWRIGHT_CHANNEL,
  PERF_CHROMIUM_PATH: process.env.PERF_CHROMIUM_PATH,
  PERF_SAMPLES: String(count), PERF_INCLUDE_LONG: process.argv[3] === "--long" ? "1" : "0",
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:4319",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_browser_regression_fixture",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "browser-regression-fixture",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "AQID",
};
const result = { revision: "snapshot", node: process.version, samples: [], failures: [] };
let stage = "snapshot";
try {
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    result.revision = git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain") ? "+local" : "");
  } catch { /* Exported source trees have no commit metadata. */ }
  for (const file of ["app", "components", "lib", "types", "public", "tests", "scripts", "instrumentation-client.ts",
    "supabase/functions/_shared/delivery-options.ts", "next.config.mjs", "postcss.config.js", "tailwind.config.ts", "tsconfig.json",
    "package.json", "package-lock.json"]) {
    cpSync(join(root, file), join(cwd, file), {
      recursive: true,
      filter: path => !basename(path).startsWith(".env"),
    });
  }
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, env, stdio: "ignore" });
  stage = "offline-install";
  run("npm", ["ci", "--offline", "--ignore-scripts", "--no-fund", "--no-audit"]);
  stage = "production-build";
  run("npm", ["run", "build"]);
  stage = "browser";
  run(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", "tests/performance/config.ts"]);
} catch {
  result.failures.push(stage);
  process.exitCode = 1;
} finally {
  try {
    Object.assign(result, JSON.parse(readFileSync(join(cwd, "samples.json"), "utf8")));
  } catch {
    if (!result.failures.length) result.failures.push("missing-samples");
  }
  if (result.failures.length || result.samples.some(sample => sample.failed)) process.exitCode = 1;
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  rmSync(cwd, { recursive: true, force: true });
}
