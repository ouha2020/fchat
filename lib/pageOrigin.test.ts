import { describe, expect, it } from "vitest";
import { membersHref, membersOrigin, pageOrigin } from "./pageOrigin";

describe("family menu return paths", () => {
  for (const source of ["me", "album", "schedule", "notes"] as const) {
    it("keeps the " + source + " tab through a member's child page", () => {
      const path = membersHref(source);
      const entry = membersOrigin(new URL(path, "https://example.test").searchParams);
      expect(entry.href).toBe("/" + source);
      const child = pageOrigin(new URLSearchParams(entry.childOrigin));
      expect(child.href).toBe(path);
      expect(child.label).toBe("membersBack");
    });
  }
  it("uses chat for unknown or repeated sources and never forwards arbitrary URLs", () => {
    for (const value of ["/admin", "https://example.test", "__proto__", "constructor", "members", "album&from=notes"]) {
      const entry = membersOrigin(new URLSearchParams("from=" + value));
      expect(entry.href).toBe("/chat");
      expect(entry.childOrigin).toBe("from=members");
      const child = pageOrigin(new URLSearchParams("from=members&membersFrom=" + value.replace("&from=", "&membersFrom=")));
      expect(child.href).toBe("/members");
    }
    expect(pageOrigin(new URLSearchParams("from=members&from=me")).source).toBeNull();
  });
});
