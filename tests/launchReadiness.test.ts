import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readLaunchReadiness } from "@/lib/admin/launchReadiness";
import { buildSystemHealthReport } from "@/lib/admin/systemHealth";
import { getPublicOperator } from "@/lib/publicOperator";

const probe = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", probe.mockReset());
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.supabase.co/");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_synthetic");
  vi.stubEnv("PUBLIC_OPERATOR_NAME", "Synthetic test");
  vi.stubEnv("PUBLIC_OPERATOR_ADDRESS", "Test address");
  vi.stubEnv("PUBLIC_OPERATOR_REPRESENTATIVE", "Test representative");
  vi.stubEnv("PUBLIC_SUPPORT_EMAIL", "help@example.test");
  vi.stubEnv("RESEND_API_KEY", "synthetic-test-key");
  vi.stubEnv("EMAIL_FROM", "sender@example.test");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function checks() {
  const report = buildSystemHealthReport({}, null, {
    systemHealthSecretConfigured: true, pushFlushSecretConfigured: true,
    cronSecretConfigured: true, scheduleReminderSecretConfigured: true,
    launch: await readLaunchReadiness(),
  });
  return report.groups.find(group => group.id === "launch")!.checks;
}

describe("invitation service checks", () => {
  it("uses only the configured public key, never invites or signs up", async () => {
    probe.mockResolvedValueOnce(Response.json({ disable_signup: true, other: "unrelated" }));
    const result = await checks();
    expect(probe).toHaveBeenCalledExactlyOnceWith(new URL("https://synthetic.supabase.co/auth/v1/settings"), {
      headers: { apikey: "sb_publishable_synthetic" }, credentials: "omit", cache: "no-store",
      redirect: "error", signal: expect.any(AbortSignal),
    });
    expect(result.map(c => c.status)).toEqual(["pass", "pass", "pass", "info"]);
    expect(JSON.stringify(result)).not.toMatch(/synthetic|unrelated|example.test/i);
    expect(buildSystemHealthReport({}).groups.some(g => g.id === "launch")).toBe(false);
  });

  it("distinguishes open registration from unavailable evidence", async () => {
    probe.mockResolvedValueOnce(Response.json({ disable_signup: false }));
    expect((await checks())[0]).toMatchObject({ status: "fail", message: expect.stringContaining("仍然开启") });
    probe.mockRejectedValueOnce(new Error("private diagnostics"));
    probe.mockResolvedValueOnce(Response.json({ disable_signup: true }, { status: 503 }));
    probe.mockResolvedValueOnce(Response.json({ disable_signup: "true" }));
    probe.mockResolvedValueOnce(new Response("not json"));
    for (let i = 0; i < 4; i++) {
      expect((await checks())[0]).toMatchObject({ status: "fail", message: "暂时无法核实公共注册开关。" });
    }
  });

  it("does not probe an unrelated host or derive contacts from the sender", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.supabase.co.other.test");
    vi.stubEnv("PUBLIC_SUPPORT_EMAIL", "");
    vi.stubEnv("RESEND_API_KEY", " ");
    const result = await checks();
    expect(probe).not.toHaveBeenCalled();
    expect(result.map(c => c.status)).toEqual(["fail", "warn", "warn", "info"]);
    expect(getPublicOperator().email).toBeNull();
  });

  it("only exports the published details and rejects mail headers", () => {
    expect(getPublicOperator()).toEqual({
      name: "Synthetic test", address: "Test address", representative: "Test representative", email: "help@example.test",
    });
    for (const input of ["help@example.test?cc=another@example.test", "name%0D%0A@example.test", "not an email"]) {
      vi.stubEnv("PUBLIC_SUPPORT_EMAIL", input);
      expect(getPublicOperator().email).toBeNull();
    }
  });
});
