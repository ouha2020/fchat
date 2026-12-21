import { describe, expect, it } from "vitest";

import {
  audioBlobSchema, familyCodeSchema, imageFileSchema, nicknameSchema, roleSchema, textMessageSchema, uuidSchema,
} from "./clientValidation";
import { MAX_UPLOAD_BYTES } from "./mediaLimits";
import { uploadAuthSchema, uuidSchema as serverUuid } from "./validation";
import { ZodError } from "zod";

describe("client input validation", () => {
  it("preserves normalization, character restrictions and join limits", () => {
    expect(familyCodeSchema.parse(" ab12cd ")).toBe("AB12CD");
    expect(familyCodeSchema.parse("12".repeat(6))).toBe("12".repeat(6));
    for (const code of ["", "ABCDE", "X".repeat(13), "EF-1234", "１２３４５６"]) {
      expect(() => familyCodeSchema.parse(code)).toThrow("invalid_family_code");
    }
    expect(nicknameSchema.parse("  家  ")).toBe("家");
    expect(() => nicknameSchema.parse("  ")).toThrow("nickname_required");
    expect(() => nicknameSchema.parse("人".repeat(21))).toThrow("nickname_too_long");
    expect(roleSchema.parse("child")).toBe("child");
    expect(roleSchema.safeParse("unknown").success).toBe(false);
  });

  it("matches server UUID decisions and preserves server error handling", () => {
    for (const id of ["", null, undefined, "bogus", "00000000-0000-0000-0000-000000000000",
      "10000000-0000-4000-8000-000000000001", "10000000-0000-7000-b000-000000000001",
      "10000000-0000-4000-f000-000000000001"]) {
      expect(uuidSchema.safeParse(id).success).toBe(serverUuid.safeParse(id).success);
    }
    expect(() => uuidSchema.parse("bad")).toThrow("invalid_id");
    expect(() => uploadAuthSchema.parse({})).toThrow(ZodError);
  });

  it("rejects empty and over-limit text", () => {
    expect(() => textMessageSchema.parse(" \n ")).toThrow("message_empty");
    expect(textMessageSchema.parse(" " + "文".repeat(1000))).toHaveLength(1000);
    expect(() => textMessageSchema.parse("文".repeat(1001))).toThrow("message_too_long");
  });

  it("checks media size, type and object class before upload", () => {
    const image = new File(["fixture"], "test.png", { type: "image/png" });
    expect(imageFileSchema.parse(image)).toBe(image);
    expect(() => imageFileSchema.parse(new File([], "empty.png", { type: "image/png" }))).toThrow("image_too_large");
    expect(() => imageFileSchema.parse(new File(["x"], "x", { type: "text/plain" }))).toThrow("invalid_image_type");
    expect(imageFileSchema.safeParse(new Blob(["x"], { type: "image/png" })).success).toBe(false);
    const large = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    expect(() => imageFileSchema.parse(new File([large], "large.png", { type: "image/png" }))).toThrow("image_too_large");
    expect(() => audioBlobSchema.parse(new Blob([large]))).toThrow("audio_too_large");
    expect(() => audioBlobSchema.parse(new Blob([]))).toThrow("audio_too_large");
    expect(audioBlobSchema.safeParse(new Blob([large.subarray(1)])).success).toBe(true);
  });
});
