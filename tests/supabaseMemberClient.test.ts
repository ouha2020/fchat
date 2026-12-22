import { createClient } from "@supabase/supabase-js";
import { RealtimeClient } from "@supabase/realtime-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const base = "https://project.invalid/gateway";
const key = "sb_publishable_synthetic";
const payload = { p_member_id: "member-fixture", p_member_token: "synthetic-only", p_device_id: "fixture" };

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", base);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", key);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "legacy-anon-fixture");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([200, 403])("keeps anonymous RPC request and response semantics for HTTP %i", async status => {
  const requests: Request[] = [];
  const result = status === 200 ? [{ member_id: payload.p_member_id }] : {
    message: "denied", code: "42501", details: null, hint: null,
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit) => {
    requests.push(new Request(input, init));
    return Response.json(result, { status });
  });
  const previous = createClient(base, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 5 } },
  });
  const { getSupabase } = await import("@/lib/supabaseClient");
  const expected = await previous.rpc("validate_member", payload);
  const actual = await getSupabase().rpc("validate_member", payload);
  expect(getSupabase()).toBe(getSupabase());
  expect(actual.status).toBe(status);
  expect(actual.data).toEqual(expected.data);
  expect(actual.error?.code).toEqual(expected.error?.code);
  expect(requests).toHaveLength(2);
  const [original, current] = requests;
  expect(current.method).toBe("POST");
  expect(current.url).toBe(base + "/rest/v1/rpc/validate_member");
  expect(current.url).toBe(original.url);
  expect(await current.json()).toEqual(payload);
  for (const header of ["apikey", "authorization", "content-type", "content-profile", "prefer"]) {
    expect(current.headers.get(header)).toBe(original.headers.get(header));
  }
  expect(current.headers.get("apikey")).toBe(key);
  expect(current.headers.get("authorization")).toBe("Bearer " + key);
  expect(current.headers.get("content-profile")).toBe("public");
});

it("shares one Realtime client with the same public key, socket options and reconnect identity", async () => {
  const { getMemberRealtime } = await import("@/lib/memberRealtime");
  const socket = getMemberRealtime();
  expect(socket).toBe(getMemberRealtime());
  if (!(socket instanceof RealtimeClient)) throw Error("missing realtime client");
  const previous = createClient(base, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 5 } },
  });
  expect(socket.endpointURL()).toBe(previous.realtime.endpointURL());
  const url = new URL(socket.endpointURL());
  expect(url.protocol).toBe("wss:");
  expect(url.searchParams.get("apikey")).toBe(key);
  expect(url.searchParams.get("eventsPerSecond")).toBe("5");
  expect(await socket.accessToken?.()).toBe(key);
  expect(socket.isConnected()).toBe(false);
});

it("supports local HTTP and legacy anonymous keys without attaching an account", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", " http://127.0.0.1:4319/ ");
  const { memberEndpoint } = await import("@/lib/supabaseConfig");
  expect(memberEndpoint("rest")).toEqual({ endpoint: "http://127.0.0.1:4319/rest/v1", key: "legacy-anon-fixture" });
  expect(memberEndpoint("realtime").endpoint).toBe("ws://127.0.0.1:4319/realtime/v1");
});

it.each(["", "file:///local", "ftp://project.invalid"])("refuses a missing or non-HTTP project address", async address => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", address);
  const { memberEndpoint } = await import("@/lib/supabaseConfig");
  expect(() => memberEndpoint("rest")).toThrow();
  expect(() => memberEndpoint("realtime")).toThrow();
});
