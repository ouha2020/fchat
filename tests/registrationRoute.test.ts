import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), code: vi.fn(), user: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => ({ rpc: mocks.rpc, auth: { admin: { createUser: mocks.create, updateUserById: mocks.update } } }) }));
vi.mock("@/lib/accountServer", async (original) => ({ ...await original<typeof import("@/lib/accountServer")>(),
  requireAuthUser: mocks.user, ensurePendingFamilyCode: mocks.code }));
import { FAMILY_SAFETY_POLICY } from "@/lib/familySafety";
import { POST } from "@/app/api/auth/register/route";
import { POST as createFamily } from "@/app/api/auth/create-family/route";

function request(email: unknown = "invited@example.test", extra: Record<string, string> = {}, adultConsent: unknown = FAMILY_SAFETY_POLICY) {
  return POST(new NextRequest("http://localhost/api/auth/register", { method: "POST",
    headers: { "content-type": "application/json", ...extra },
    body: JSON.stringify({ email, password: "synthetic-password", adultConsent }) }));
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("FAMILY_REGISTRATION_ALLOWED_EMAILS", "invited@example.test, second@example.test");
  mocks.update.mockResolvedValue({ error: null });
  mocks.create.mockResolvedValue({ data: { user: { id: "invited-owner" } }, error: null });
  mocks.code.mockResolvedValue({ status: "sent" });
});
afterEach(() => vi.unstubAllEnvs());
describe("invited owner registration", () => {
  it("only creates an approved owner and sends the existing verification code", async () => {
    const response = await request("  INVITED@example.test  ");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      email: "invited@example.test",
      app_metadata: { adult_consent: FAMILY_SAFETY_POLICY, adult_consent_at: expect.any(String) },
    }));
    expect(mocks.code).toHaveBeenCalledWith("invited-owner", "invited@example.test", true);
  });
  it.each(["uninvited@example.test", "invited@example.test.attacker", "second@other.test"])("denies %s without creating users or sending email", async (email) => {
    expect((await request(email)).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.code).not.toHaveBeenCalled();
  });
  it.each([null, true, "teen", "expired"])("rejects an invited email with invalid adult confirmation %s", async (value) => {
    expect((await request(undefined, {}, value)).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.code).not.toHaveBeenCalled();
  });
  it("keeps signup closed when no invitations are configured", async () => {
    vi.stubEnv("FAMILY_REGISTRATION_ALLOWED_EMAILS", "");
    expect((await request()).status).toBe(403); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("rejects large, non-string, and cross-origin input before creating users", async () => {
    expect((await request({ value: "invited@example.test" })).status).toBe(400);
    expect((await request("a".repeat(20_000))).status).toBe(413);
    expect((await request(undefined, { origin: "https://unrelated.example.test" })).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("family creation requires an invited adult", () => {
  async function create(email: string, signedVersion?: string, adultConsent?: string) {
    // Mutable user_metadata must never stand in for a server-issued receipt.
    mocks.user.mockResolvedValue({ email, user: { id: "creator", app_metadata: { adult_consent: signedVersion },
      user_metadata: { adult_consent: FAMILY_SAFETY_POLICY } } });
    mocks.rpc.mockResolvedValue({ data: { is_admin: true }, error: null });
    return createFamily(new NextRequest("http://localhost/api/auth/create-family", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familyCode: "TESTONLY", familyName: "Test", nickname: "Owner", role: "child", adultConsent }) }));
  }

  it("enforces the invitation even after authentication", async () => {
    expect((await create("other@example.test", FAMILY_SAFETY_POLICY)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("requires fresh consent for old accounts and ignores editable metadata", async () => {
    expect((await create("invited@example.test")).status).toBe(403);
    expect((await create("invited@example.test", "old", "old")).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect((await create("invited@example.test", undefined, FAMILY_SAFETY_POLICY)).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith("creator", {
      app_metadata: { adult_consent: FAMILY_SAFETY_POLICY, adult_consent_at: expect.any(String) },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("does not create a family if legacy confirmation cannot be recorded", async () => {
    mocks.update.mockResolvedValueOnce({ error: { message: "synthetic" } });
    expect((await create("invited@example.test", undefined, FAMILY_SAFETY_POLICY)).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not require a second confirmation after registration", async () => {
    expect((await create("invited@example.test", FAMILY_SAFETY_POLICY)).status).toBe(200);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
