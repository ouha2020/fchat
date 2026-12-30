import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectBrowserLanguage, getLanguagePreference, getStoredLanguage, normalizeLanguage, saveLanguage,
} from "@/lib/entryLanguage";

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

  it("ignores invalid preferences and does not pin a detected locale", () => {
    const store = new Map([["family-chat:language", "invalid"]]);
    vi.stubGlobal("window", { localStorage: {
      getItem: store.get.bind(store), setItem: store.set.bind(store), removeItem: store.delete.bind(store),
    } });
    vi.stubGlobal("navigator", { language: "ja-JP" });
    expect(getLanguagePreference()).toBe("system");
    expect(getStoredLanguage()).toBe("ja");
    saveLanguage("en");
    expect(getStoredLanguage()).toBe("en");
    saveLanguage("system");
    expect(getStoredLanguage()).toBe("ja");
    expect(store.size).toBe(0);
  });

  it("can still detect a language without access to storage", () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("blocked"); } });
    vi.stubGlobal("navigator", { language: "en-US" });
    expect(getStoredLanguage()).toBe("en");
    expect(() => saveLanguage("system")).not.toThrow();
    expect(() => saveLanguage("zh")).not.toThrow();
  });
});
