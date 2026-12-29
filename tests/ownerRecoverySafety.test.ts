import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ from: vi.fn(), user: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => ({ from: auth.from }) }));
vi.mock("@/lib/accountServer", async original => ({
  ...await original<typeof import("@/lib/accountServer")>(), requireAuthUser: auth.user,
}));
import { POST } from "@/app/api/auth/owner-admin/route";

const profile = { id: "member", nickname: "Family", is_admin: false, role: "father" };

function recover(matches = [profile], protectedIdentity = false) {
  auth.from.mockImplementation((table: string) => {
    if (table === "families") {
      const query = { select: () => query, eq: () => query, maybeSingle: () => ({
        data: { id: "synthetic", name: "Example", family_code: "TESTONLY", owner_user_id: "creator" },
      }) };
      return query;
    }
    const query = {
      select: () => query, eq: () => query, in: () => query, limit: () => ({ data: matches }),
      update: auth.update.mockImplementation(() => ({
        eq: () => ({ error: protectedIdentity ? { message: "protected_identity" } : null }),
      })),
    };
    return query;
  });
  return POST(new NextRequest("http://localhost/api/auth/owner-admin", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "rejoin_member", familyCode: "TESTONLY", nickname: "Family" }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.user.mockResolvedValue({ user: { id: "creator" } });
});

it("refuses ambiguous recovery without removing a namesake", async () => {
  expect((await recover([profile, { ...profile, id: "other" }])).status).toBe(403);
  expect(auth.update).not.toHaveBeenCalled();
});

it("denies protected profile recovery without issuing a replacement credential", async () => {
  const response = await recover([profile], true);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "protected_identity" });
});

it("does not return the reusable code to ordinary restored profiles", async () => {
  const response = await recover();
  expect(response.status).toBe(200);
  expect((await response.json()).session.family_code).toBe("");
  expect(auth.update).toHaveBeenCalledTimes(1);
});
