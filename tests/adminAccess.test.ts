import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/session/route";
import { GET as health } from "@/app/api/admin/system-health/route";
import { auditSecurityEvent, withAdminGuard } from "@/lib/admin/server";

const db = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabaseAdmin", () => ({
  getSupabaseAdmin: () => ({ auth: { getUser: db.getUser }, from: db.from, rpc: db.rpc }),
}));

const user = { id: "synthetic-owner", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
const active = { id: user.id, email: user.email, display_name: null, status: "active", role: "readonly" };
const request = (origin = "https://app.example.test") => new Request("https://app.example.test/api/admin/session", {
  headers: { origin, authorization: "Bearer synthetic" },
});
const record = vi.fn();
const write = vi.fn();
const seen = vi.fn();
let profile: typeof active | null;
let concurrent: typeof profile;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ADMIN_BOOTSTRAP_EMAILS", user.email);
  profile = { ...active };
  concurrent = null;
  db.getUser.mockResolvedValue({ data: { user }, error: null });
  record.mockResolvedValue({ error: null });
  db.from.mockImplementation((table: string) => {
    if (table === "admin_audit_logs") return { insert: record };
    if (table === "admin_role_permissions") return { select: () => ({
      eq: (_key: string, role: string) => ({
        data: [{ permission: "admin.session" }, ...(role === "super_admin"
          ? [{ permission: "admin.manage" }, { permission: "system_health.read" }] : [])],
      }),
    }) };
    if (table !== "admin_profiles") throw new Error("Unexpected table");
    const filters = new Map<string, string>();
    const read = () => ({ data: profile && [...filters].every(([key, value]) =>
      profile?.[key as keyof typeof active] === value) ? profile : null, error: null });
    const query = {
      select: () => query,
      eq: (key: string, value: string) => { filters.set(key, value); return query; },
      update: (values: unknown) => { seen(values); return query; },
      upsert: (values: typeof active, options: { ignoreDuplicates?: boolean }) => {
        write(values);
        if (concurrent) profile = concurrent;
        if (!profile || !options.ignoreDuplicates) profile = { ...active, ...values };
        return query;
      },
      maybeSingle: read, single: read,
    };
    return query;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("server-side administrator permissions", () => {
  it("keeps disabled profiles disabled even when the initial setup list is retained", async () => {
    profile = { ...active, status: "disabled" };
    expect((await GET(request())).status).toBe(403);
    expect(write).not.toHaveBeenCalled();
    expect(seen).not.toHaveBeenCalled();
  });
  it("preserves a reduced role and denies actions outside the granted permissions", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    expect((await withAdminGuard(request(), "admin.manage", handler)).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ admin: { role: "readonly", permissions: ["admin.session"] } });
    expect(write).not.toHaveBeenCalled();
  });
  it("initializes a confirmed new administrator only once", async () => {
    profile = null;
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ admin: { role: "super_admin" } });
    expect((await GET(request())).status).toBe(200);
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("requires a verified email for initial setup", async () => {
    profile = null;
    db.getUser.mockResolvedValue({ data: { user: { ...user, email_confirmed_at: null } } });
    expect((await GET(request())).status).toBe(403);
    expect(write).not.toHaveBeenCalled();
  });
  it("does not enroll an unlisted user and lets an existing admin work after setup ends", async () => {
    vi.stubEnv("ADMIN_BOOTSTRAP_EMAILS", "");
    profile = null;
    expect((await GET(request())).status).toBe(403);
    profile = { ...active };
    expect((await GET(request())).status).toBe(200);
    expect(write).not.toHaveBeenCalled();
  });
  it("keeps a concurrently provisioned profile authoritative", async () => {
    profile = null;
    concurrent = { ...active, status: "disabled" };
    expect((await GET(request())).status).toBe(403);
    expect(seen).not.toHaveBeenCalled();
  });
  it("checks the role and active status again before running the handler", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    seen.mockImplementationOnce(() => { profile = { ...active, status: "disabled" }; });
    expect((await withAdminGuard(request(), "admin.session", handler)).status).toBe(403);
    seen.mockImplementationOnce(() => { profile = { ...active }; });
    profile = { ...active, role: "super_admin" };
    expect((await withAdminGuard(request(), "admin.manage", handler)).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });
  it("rejects requests from a different origin before authentication", async () => {
    expect((await GET(request("https://other.example.test"))).status).toBe(403);
    expect(db.getUser).not.toHaveBeenCalled();
  });
  it("only checks public signup after authorization and never returns the settings response", async () => {
    vi.stubEnv("SYSTEM_HEALTH_SECRET", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_synthetic");
    const fetchSettings = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      disable_signup: false, unrelated: "synthetic-private-field",
    }));
    expect((await health(request())).status).toBe(403);
    expect(fetchSettings).not.toHaveBeenCalled();
    profile = { ...active, role: "super_admin" };
    db.rpc.mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({ data: true });
    const response = await health(request());
    expect(fetchSettings).toHaveBeenCalledTimes(1);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const text = await response.text();
    expect(text).toContain("launch:signup");
    expect(text).not.toContain("synthetic-private-field");
  });
  it("limits health diagnostics to authorized administrators and safe failure summaries", async () => {
    vi.stubEnv("SYSTEM_HEALTH_SECRET", "");
    expect((await health(request())).status).toBe(403);
    expect(db.rpc).not.toHaveBeenCalled();
    profile = { ...active, role: "super_admin" };
    const error = new Error("synthetic private diagnostic");
    db.rpc.mockResolvedValueOnce({ error }).mockResolvedValueOnce({ data: true });
    const response = await health(request());
    expect((await response.clone().json()).ok).toBe(false);
    expect(await response.text()).not.toContain(error.message);
    db.rpc.mockRejectedValueOnce(error).mockResolvedValueOnce({ data: true });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await health(request())).status).toBe(500);
    expect(JSON.stringify(record.mock.calls)).not.toContain(error.message);
  });
  it("keeps provider diagnostics out of responses and logs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = new Error("synthetic private diagnostic");
    record.mockRejectedValueOnce(error);
    await auditSecurityEvent(request(), { action: "check", targetType: "test", targetId: "id", reason: "test" });
    const response = await withAdminGuard(request(), "admin.session", async () => { throw error; });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "admin_request_failed" });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(error.message);
  });
});
