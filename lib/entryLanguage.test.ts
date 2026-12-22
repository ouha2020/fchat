import { describe, expect, it } from "vitest";
import { ENTRY_ZH, loadEntryLanguage, translateWithFallback } from "./entryLanguage";
import { loadLanguageDictionary, translate } from "./i18n";

describe("entry language boundary", () => {
  it("keeps the synchronous Chinese fallback for both entry and member copy", () => {
    expect(translateWithFallback(ENTRY_ZH, "ja", "welcomeTagline")).toBe(ENTRY_ZH.welcomeTagline);
    expect(translate("en", "chatDetails")).toBe("消息详情");
    expect(translateWithFallback(ENTRY_ZH, "zh", "toastDismiss", { message: "x" })).toBe("关闭提示 x");
  });

  it.each(["zh", "ja", "en"] as const)("matches all entry translations in %s", async language => {
    const [entry, all] = await Promise.all([loadEntryLanguage(language), loadLanguageDictionary(language)]);
    for (const key of Object.keys(ENTRY_ZH)) {
      expect(entry[key]).toBeTruthy();
      expect(entry[key]).toBe(all[key]);
      expect(translateWithFallback(ENTRY_ZH, language, key)).toBe(translate(language, key));
    }
    expect(all.chatDetails).toBeTruthy();
    if (language === "zh") expect(entry.chatDetails).toBeUndefined();
  });
});
