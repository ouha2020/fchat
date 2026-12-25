import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

function report() {
  const samples = ["chat", "member", "guest", "calendar", "long"].flatMap(scenario =>
    Array.from({ length: 5 }, (_, iteration) => ({
      scenario, iteration, readyMs: 900, guestRouteRequests: 0,
      initialReads: [scenario === "guest" ? 0 : 1, 1, 1, 1, 1], failed: false,
      startup: { validateStartMs: 120, validateEndMs: 350, messagesStartMs: 400, messagesEndMs: 700,
        mountedMs: 800, inputMs: 810, afterMessagesBlockingMs: 20 },
    })));
  return { browser: "test-browser", samples, conditions: { viewport: { width: 390, height: 844 }, dpr: 2, cpu: 4,
    warmups: 1, guestMbps: 4, guestLatencyMs: 100, startupRpcDelayMs: 100, serviceWorkers: false } };
}

function run(value: ReturnType<typeof report>, ...args: string[]) {
  return spawnSync(process.execPath, ["scripts/check-performance.mjs", ...args], { input: JSON.stringify(value), encoding: "utf8" });
}

it("checks six medians including per-sample render time, accepting the exact budget", () => {
  const input = report();
  input.samples.at(-1)!.readyMs = 6000;
  const exact = run(input);
  expect(exact.status).toBe(0);
  expect(JSON.parse(exact.stdout).checks).toHaveLength(6);
  input.samples.at(-2)!.readyMs = 940;
  input.samples.at(-3)!.readyMs = 950;
  const miss = run(input);
  expect(miss.status).toBe(1);
  expect(JSON.parse(miss.stdout).checks).toContainEqual({
    scenario: "long", metric: "messagesToReadyMs", median: 240, limit: 200, passed: false,
  });
});

it.each(["missing", "duplicate", "failed", "cpu", "order", "reads", "invalid"])(
  "rejects %s samples without echoing input", problem => {
    const input = report();
    const first = input.samples[0];
    if (problem === "missing") input.samples.pop();
    if (problem === "duplicate") first.iteration = 1;
    if (problem === "failed") first.failed = true;
    if (problem === "cpu") input.conditions.cpu = 1;
    if (problem === "order") first.startup.messagesStartMs = 300;
    if (problem === "reads") first.initialReads[1] = 2;
    if (problem === "invalid") first.readyMs = NaN;
    const result = run(Object.assign(input, { privateField: "fixture-private" }));
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("fixture-private");
  });

it("flags changes above 15% without overriding budgets or comparing different browsers", () => {
  const dir = mkdtempSync(join(tmpdir(), "performance-baseline-"));
  try {
    const path = join(dir, "before.json");
    const baseline = report();
    for (const row of baseline.samples) {
      if (row.scenario === "guest" || row.scenario === "calendar") row.readyMs = 700;
      row.startup.afterMessagesBlockingMs = 0;
    }
    writeFileSync(path, JSON.stringify(baseline));
    const candidate = report();
    for (const row of candidate.samples) if (row.scenario === "guest") row.readyMs = 805;
    const result = run(candidate, "--details", "--baseline", path);
    expect(result.status).toBe(0);
    const { comparison } = JSON.parse(result.stdout);
    expect(comparison).toContainEqual(expect.objectContaining({ scenario: "guest", changePct: 15, review: false }));
    expect(comparison).toContainEqual(expect.objectContaining({ scenario: "calendar", deltaMs: 200, review: true }));
    expect(comparison).toContainEqual(expect.objectContaining({ changePct: null, review: true }));
    candidate.browser = "other-browser";
    expect(run(candidate, "--baseline", path).status).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
