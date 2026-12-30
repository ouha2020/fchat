import { afterEach, describe, expect, it, vi } from "vitest";
import { detectBrowserLanguage, normalizeLanguage } from "@/lib/entryLanguage";
import { humanizeError } from "@/lib/errors";

afterEach(() => vi.unstubAllGlobals());

describe("device language", () => {
  it.each([
    ["zh-Hant-TW", "zh"], ["ja-JP", "ja"], ["EN_GB", "en"], ["english", null], ["javanese", null],
  ])("matches a supported base language in %s", (tag, expected) => {
    expect(normalizeLanguage(tag)).toBe(expected);
  });

  it.each([
    ["ja-JP", ["zh-CN"], "ja"],
    ["zh-Hant-TW", ["en-US"], "zh"],
    ["en-CA", [], "en"],
    ["fr-FR", ["fr-FR", "ja-JP", "zh-CN"], "en"],
    ["de-DE", [], "en"],
    ["", ["zh-HK"], "zh"],
    [undefined, [], "en"],
  ] as const)("uses the current device language %s or English", (language, languages, expected) => {
    vi.stubGlobal("navigator", { language, languages });
    expect(detectBrowserLanguage()).toBe(expected);
  });

  it("ignores legacy language choices, including for error messages", () => {
    const getItem = vi.fn(() => "zh");
    vi.stubGlobal("window", { localStorage: { getItem } });
    vi.stubGlobal("navigator", { language: "ja-JP" });
    expect(detectBrowserLanguage()).toBe("ja");
    expect(humanizeError("upload_failed")).toBe(humanizeError("upload_failed", "ja"));
    expect(getItem).not.toHaveBeenCalled();
  });

  it("falls back to English without a browser language", () => {
    vi.stubGlobal("navigator", undefined);
    expect(detectBrowserLanguage()).toBe("en");
  });
});
