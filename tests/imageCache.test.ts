import { expect, it } from "vitest";
import { imageWriteMode } from "@/lib/imageCache";

const mib = 1024 * 1024;

it("bounds pending writes by the first exhausted budget, including the new blob", () => {
  expect(imageWriteMode(4, 16 * mib)).toBe("background");
  expect(imageWriteMode(5, 1)).toBe("wait");
  expect(imageWriteMode(1, 16 * mib + 1)).toBe("wait");
  expect(imageWriteMode(8, 32 * mib)).toBe("wait");
  expect(imageWriteMode(9, 1)).toBe("skip");
  expect(imageWriteMode(1, 32 * mib + 1)).toBe("skip");
});
