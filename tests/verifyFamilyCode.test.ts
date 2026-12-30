import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/verify-family-code/route";

const admin = vi.hoisted(() => ({ from: vi.fn(), auth: { getUser: vi.fn() } }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => admin }));

type Row = Record<string, string | boolean>;
const attempts: Row[] = [];
const code = {
  id: "pending-1", user_id: "fixture-owner", family_code: "ABC123",
  expires_at: "2031-01-01T00:00:00.000Z", status: "pending",
};
let unavailable = false;
let consumeDuringCheck = false;

// Only synthetic rows. Each query observes committed reservations from all callers.
function table(name: string) {
  const rows: Row[] = name === "join_attempts" ? attempts : name === "pending_family_codes" ? [code] : [];
  const filters: ((row: Row) => boolean)[] = [];
  let remove = false;
  let update: Row | undefined;
  let insert: Row | undefined;
  function execute(single: boolean) {
    if (unavailable) return { data: null, error: { message: "unavailable" } };
    if (insert) {
      const row = { ...insert, id: crypto.randomUUID(), created_at: new Date().toISOString() };
      rows.push(row);
      return { data: row, error: null };
    }
    if (update && consumeDuringCheck) code.status = "used";
    const result = rows.filter(row => filters.every(predicate => predicate(row)));
    if (remove) result.forEach(row => rows.splice(rows.indexOf(row), 1));
    if (update) result.forEach(row => Object.assign(row, update));
    return { data: single ? result[0] ?? null : result, error: null };
  }
  return {
    select() { return this; },
    order() { return this; },
    limit() { return this; },
    eq(key: string, value: unknown) { filters.push(row => row[key] === value); return this; },
    in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return this; },
    gt(key: string, value: string) { filters.push(row => String(row[key]) > value); return this; },
    lte(key: string, value: string) { filters.push(row => String(row[key]) <= value); return this; },
    insert(row: Row) { insert = row; return this; },
    update(row: Row) { update = row; return this; },
    delete() { remove = true; return this; },
    single() { return execute(true); },
    maybeSingle() { return execute(true); },
    then(resolve: (value: unknown) => void) { resolve(execute(false)); },
  };
}

function verify(familyCode = "XXXXXX", authorization = "Bearer fixture-owner") {
  return POST(new NextRequest("https://fixture.invalid/api/auth/verify-family-code", {
    method: "POST", headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify({ familyCode }),
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
  attempts.length = 0;
  unavailable = consumeDuringCheck = false;
  code.status = "pending";
  admin.auth.getUser.mockImplementation((id: string) => ({ data: { user: { id, email: "user@example.invalid" } } }));
  admin.from.mockClear().mockImplementation(table);
});
afterEach(() => { vi.useRealTimers(); });

describe("emailed family code attempts", () => {
  it("charges only wrong checks to this account and expires the minute limit", async () => {
    for (let i = 0; i < 4; i++) expect((await verify()).status).toBe(400);
    expect((await verify(" abc123 ")).status).toBe(200);
    expect(code.status).toBe("verified");
    expect((await verify()).status).toBe(400);
    expect((await verify()).status).toBe(429);
    expect(attempts).toHaveLength(5);
    expect(JSON.stringify(attempts)).not.toMatch(/fixture-owner|XXXXXX|ABC123/);
    expect((await verify(code.family_code, "Bearer another-owner")).status).toBe(400);
    vi.advanceTimersByTime(60_001);
    expect((await verify(code.family_code)).status).toBe(200);
  });

  it("enforces the hourly budget and cleans old reservations for this account", async () => {
    for (let minute = 0; minute < 6; minute++) {
      for (let i = 0; i < 5; i++) expect((await verify()).status).toBe(400);
      vi.advanceTimersByTime(61_000);
    }
    expect((await verify()).status).toBe(429);
    vi.advanceTimersByTime(3_600_001);
    expect((await verify(code.family_code)).status).toBe(200);
    expect(attempts).toHaveLength(0);
  });

  it("caps parallel lookups, including simultaneous submissions", async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => verify()));
    expect(responses.filter(response => response.status === 429).length).toBeGreaterThanOrEqual(3);
    expect(admin.from.mock.calls.filter(([name]) => name === "pending_family_codes").length).toBeLessThanOrEqual(5);
  });

  it("requires authentication, valid input and an available counter before looking up a code", async () => {
    expect((await verify("XXXXXX", "")).status).toBe(401);
    expect((await verify("?")).status).toBe(400);
    expect(admin.from).not.toHaveBeenCalled();
    unavailable = true;
    expect((await verify(code.family_code)).status).toBe(503);
    expect(admin.from).not.toHaveBeenCalledWith("pending_family_codes");
  });

  it("keeps a code consumed during verification in its terminal state", async () => {
    consumeDuringCheck = true;
    expect((await verify(code.family_code)).status).toBe(409);
    expect(code.status).toBe("used");
  });
});
