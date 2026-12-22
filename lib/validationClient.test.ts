import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import * as server from "./validation";
import * as browser from "./validationClient";

describe("client validation matches the API", () => {
  const uuid = "10000000-0000-4000-8000-000000000001";
  const large = new Uint8Array(server.MAX_UPLOAD_BYTES + 1);
  const cases = {
    familyCodeSchema: [" ab12cd ", "12".repeat(6), "ABCDE", "X".repeat(13), "EF-1234", "１２３４５６"],
    nicknameSchema: [" 家 ", "人".repeat(20), "人".repeat(21)],
    roleSchema: ["child", "mother", "father", "other"],
    textMessageSchema: [" text ", "文".repeat(1000), "文".repeat(1001)],
    uuidSchema: [uuid, uuid.replace("4000", "7000"), uuid.replace("8000", "f000"),
      "00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff"],
    memberTokenSchema: [uuid, uuid.replace("4000", "7000"), "A".repeat(48), "A".repeat(47)],
    imageFileSchema: [new Blob(["abc"]), new File([], "bad"), new File(["abc"], "bad"),
      ...server.IMAGE_MIME_TYPES.map(type => new File([large.subarray(1)], "image", { type })),
      new File([large], "large", { type: "image/webp" })],
    audioBlobSchema: [new Blob([]), new Blob([large.subarray(1)]), new Blob([large])],
  };
  for (const key of Object.keys(cases) as Array<keyof typeof cases>) {
    it(key, () => {
      for (const value of [...cases[key], null, undefined, 0, [], {}, "  ", ""]) {
        const expected = server[key].safeParse(value);
        const result = browser[key].safeParse(value);
        expect(result.success).toBe(expected.success);
        if (expected.success) {
          expect(browser[key].parse(value)).toBe(expected.data);
        } else if (!result.success) {
          expect(result.error.issues.map(i => i.message)).toEqual(expected.error.issues.map(i => i.message));
        }
      }
    });
  }
  it("preserves server errors", () => {
    expect(() => server.uploadAuthSchema.parse({})).toThrow(ZodError);
  });
});
