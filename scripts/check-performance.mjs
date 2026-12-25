import { readFileSync } from "node:fs";

// Manual, offline checks for the --long production sample. No data is sent
// anywhere. Only print fixed metric names, counts and aggregate numbers.
const targets = {
  guest: { readyMs: 900 },
  member: { readyMs: 1200 },
  chat: { readyMs: 1000 },
  calendar: { readyMs: 900 },
  long: { messagesToReadyMs: 200, afterMessagesBlockingMs: 20 },
};

function requireSample(condition) {
  if (!condition) throw Error("invalid sample");
}

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

// Nearest rank, so p95 is the maximum when there are fewer than 20 runs.
// Keep outliers visible. Only the original six medians decide the exit code.
function distribution(values) {
  const middle = median(values); // sorts this fresh list of numbers
  const rank = p => values[Math.ceil(p * values.length) - 1];
  return { min: values[0], median: middle, p75: rank(0.75), p95: rank(0.95), max: values.at(-1) };
}

function check({ conditions: c, failures = [], samples }, details) {
  requireSample(c.viewport.width === 390 && c.viewport.height === 844 && c.dpr === 2 &&
    c.cpu === 4 && c.serviceWorkers === false && c.startupRpcDelayMs === 100 &&
    c.guestMbps === 4 && c.guestLatencyMs === 100 && c.warmups === 1);
  requireSample(Array.isArray(failures) && !failures.length && Array.isArray(samples));
  const count = samples.length / Object.keys(targets).length;
  requireSample(Number.isInteger(count) && count >= 5 && count <= 30);
  const checks = [];
  const breakdown = {};
  for (const [scenario, limits] of Object.entries(targets)) {
    const rows = samples.filter(row => row.scenario === scenario);
    requireSample(rows.length === count && new Set(rows.map(row => row.iteration)).size === count);
    const metrics = rows.map(({ failed, iteration, readyMs, startup, initialReads, guestRouteRequests }) => {
      requireSample(!failed && Number.isInteger(iteration) && iteration >= 0 && iteration < count &&
        Number.isFinite(readyMs) && readyMs > 0);
      if (scenario === "guest") requireSample(Array.isArray(initialReads) && initialReads[0] === 0);
      if (scenario === "member") requireSample(guestRouteRequests === 0);
      if (scenario === "guest" || scenario === "calendar") return { readyMs };
      requireSample(Array.isArray(initialReads) && initialReads.length === 5 && initialReads.every(n => n === 1));
      const { validateStartMs, validateEndMs, messagesStartMs, messagesEndMs,
        mountedMs, inputMs, afterMessagesBlockingMs } = startup;
      const times = [validateStartMs, validateEndMs, messagesStartMs, messagesEndMs, mountedMs, readyMs];
      requireSample(times.every((t, i) => Number.isFinite(t) && t >= (times[i - 1] ?? 0)) &&
        Number.isFinite(inputMs) && inputMs > 0 && Number.isFinite(afterMessagesBlockingMs) &&
        afterMessagesBlockingMs >= 0 && afterMessagesBlockingMs <= readyMs - messagesEndMs + 1);
      return {
        readyMs, messagesToReadyMs: readyMs - messagesEndMs, afterMessagesBlockingMs,
        beforeValidationMs: validateStartMs,
        validationMs: validateEndMs - validateStartMs,
        waitForMessagesMs: messagesStartMs - validateEndMs,
        messageRequestMs: messagesEndMs - messagesStartMs,
        responseToMountMs: mountedMs - messagesEndMs,
        mountToReadyMs: readyMs - mountedMs,
      };
    });
    if (details && scenario !== "guest" && scenario !== "calendar") {
      // Compute durations per navigation before aggregation. Individual
      // stage medians are not additive and inputMs may overlap other stages.
      breakdown[scenario] = Object.fromEntries([
        "beforeValidationMs", "validationMs", "waitForMessagesMs", "messageRequestMs",
        "responseToMountMs", "mountToReadyMs", "messagesToReadyMs", "afterMessagesBlockingMs",
      ].map(name => [name, distribution(metrics.map(row => row[name]))]));
    }
    for (const [metric, limit] of Object.entries(limits)) {
      const values = metrics.map(row => row[metric]);
      const stats = distribution(values);
      const check = { scenario, metric, median: stats.median, limit, passed: stats.median <= limit };
      if (details) Object.assign(check, stats, {
        medianMinusLimitMs: stats.median - limit,
        runsAboveLimit: values.filter(value => value > limit).length,
      });
      checks.push(check);
    }
  }
  return { samplesPerScenario: count, checks, passed: checks.every(row => row.passed),
    ...(details ? { breakdown } : {}) };
}

try {
  const current = JSON.parse(readFileSync(0, "utf8"));
  const result = check(current, process.argv.includes("--details"));
  const baselineArg = process.argv.indexOf("--baseline");
  if (baselineArg !== -1) {
    const previous = JSON.parse(readFileSync(process.argv[baselineArg + 1], "utf8"));
    const baseline = check(previous, false);
    // Both reports passed the same fixed workload checks. Comparisons are
    // observations only. Preserve the absolute budgets and their exit codes.
    requireSample(typeof current.browser === "string" && current.browser.length > 0 &&
      previous.browser === current.browser && baseline.samplesPerScenario === result.samplesPerScenario);
    result.comparison = result.checks.map(({ scenario, metric, median }, index) => {
      const before = baseline.checks[index].median;
      const deltaMs = median - before;
      return { scenario, metric, before, after: median, deltaMs,
        changePct: before ? Number((100 * deltaMs / before).toFixed(2)) : null,
        review: deltaMs > before * 0.15 };
    });
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
} catch {
  console.error("Incomplete or invalid performance data. Use a successful perf:local -- 5 --long run.");
  process.exitCode = 2;
}
