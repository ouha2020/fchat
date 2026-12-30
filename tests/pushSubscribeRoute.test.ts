import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ validate: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/memberAuthServer", () => ({ validateMemberCredentials: mocks.validate }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));

import { POST } from "@/app/api/push/subscribe/route";

const member = { member_id: "22222222-2222-4222-8222-222222222222", family_id: "11111111-1111-4111-8111-111111111111" };
const endpoint = "https://fcm.googleapis.com/shared-endpoint";
const validSubscription = {
  endpoint,
  keys: {
    p256dh: "B".repeat(64),
    auth: "A".repeat(22),
  },
};

let operations: { type: string; payload?: unknown; options?: unknown; filters: [string, unknown][] }[];

function request(body: unknown, origin = "http://localhost:3101") {
  return POST(new Request("http://localhost:3101/api/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  operations = [];
  mocks.validate.mockResolvedValue(member);
  mocks.from.mockImplementation((table: string) => {
    expect(table).toBe("push_subscriptions");
    return {
      upsert: async (payload: unknown, options: unknown) => {
        operations.push({ type: "upsert", payload, options, filters: [] });
        return { error: null };
      },
      update: (payload: unknown) => {
        const entry = { type: "update", payload, filters: [] as [string, unknown][] };
        operations.push(entry);
        const query = {
          eq: (key: string, value: unknown) => {
            entry.filters.push(["eq:" + key, value]);
            return query;
          },
          neq: (key: string, value: unknown) => {
            entry.filters.push(["neq:" + key, value]);
            return query;
          },
          then: (resolve: (value: { error: null }) => unknown) => Promise.resolve({ error: null }).then(resolve),
        };
        return query;
      },
    };
  });
});

describe("push subscribe endpoint isolation", () => {
  it.each([
    "https://unsupported.example.test/fixture",
    "http://fcm.googleapis.com/fixture",
    "https://web.push.apple.com:8443/fixture",
    "https://not-fcm.googleapis.com/fixture",
    "https://web.push.apple.com/fixture#fragment",
    "https://fcm.googleapis.com/" + "a".repeat(2048),
    null,
  ])("rejects unsupported subscription %$ before changing any device", async endpoint => {
    const response = await request({
      memberId: member.member_id, memberToken: "synthetic-token",
      subscription: { ...validSubscription, endpoint },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_subscription" });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("upserts the current member subscription and disables other members sharing the same endpoint", async () => {
    const response = await request({
      memberId: member.member_id,
      memberToken: "synthetic-token",
      familyId: member.family_id,
      subscription: validSubscription,
      platform: "android",
      preferences: { messagesEnabled: true, locationEnabled: true, importantEnabled: false },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(operations).toHaveLength(2);
    expect(operations[0]).toMatchObject({
      type: "upsert",
      options: { onConflict: "member_id,endpoint" },
      payload: {
        family_id: member.family_id,
        member_id: member.member_id,
        endpoint,
        enabled: true,
        disabled_at: null,
        disabled_reason: null,
      },
    });
    expect(operations[1]).toMatchObject({
      type: "update",
      payload: {
        enabled: false,
        disabled_reason: "endpoint_reassigned",
      },
      filters: [
        ["eq:endpoint", endpoint],
        ["neq:member_id", member.member_id],
        ["eq:enabled", true],
      ],
    });
  });

  it("rejects revoked members and cross-origin requests without touching push_subscriptions", async () => {
    expect((await request({}, "https://unrelated.example.test")).status).toBe(403);
    mocks.validate.mockResolvedValue(null);
    expect((await request({
      memberId: "removed",
      memberToken: "invalid",
      subscription: validSubscription,
    })).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
