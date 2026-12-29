import { expect, it } from "vitest";
import { buildSystemHealthReport } from "@/lib/admin/systemHealth";

function status(id: string, catalog: Parameters<typeof buildSystemHealthReport>[0]) {
  return buildSystemHealthReport(catalog).groups.flatMap(group => group.checks)
    .find(item => item.id === id)?.status;
}

it("requires guardian authentication and closes old joins without losing the new RPCs", () => {
  const grant = (name: string, grantee: string) => ({ schema: "public", name, grantee, privilege: "EXECUTE" });
  const ok = [grant("guardian_invite", "authenticated"), ...["join_family_with_consent", "member_privacy"]
    .flatMap(name => [grant(name, "anon"), grant(name, "authenticated")])];
  const id = "youth-safety:restricted";
  expect(status(id, { routineGrants: ok })).toBe("pass");
  for (const bad of [grant("guardian_invite", "anon"), grant("join_family", "PUBLIC"), grant("rejoin_family_member", "authenticated")]) {
    expect(status(id, { routineGrants: [...ok, bad] })).toBe("fail");
  }
  expect(status(id, { routineGrants: ok.slice(1) })).toBe("fail");
});

it("flags exposed guardian, consent and deletion records and missing evidence", () => {
  const id = "youth-safety:private";
  expect(status(id, {})).toBe("fail");
  expect(status(id, { tablePrivileges: [], realtimeTables: [] })).toBe("pass");
  for (const table of ["guardian_invites", "member_consents", "member_privacy_requests"]) {
    const entry = { schema: "public", table };
    expect(status(id, { tablePrivileges: [], realtimeTables: [entry] })).toBe("fail");
    expect(status(id, { tablePrivileges: [{ ...entry, privilege: "UPDATE", grantee: "anon" }], realtimeTables: [] })).toBe("fail");
  }
});

it("recognizes the exact legacy recurrence filename in local migrations", () => {
  const id = "migration:schedule_recurrence_editing";
  expect(status(id, { supabaseMigrations: [{ name: "z_schedule_recurrence_editing" }] })).toBe("pass");
  expect(status(id, { supabaseMigrations: [{ name: "other_schedule_recurrence_editing" }] })).toBe("warn");
});
