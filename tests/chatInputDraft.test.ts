import { beforeAll, describe, expect, it } from "vitest";

import { resolveChatDraft, shouldClearTextAfterSend } from "@/lib/chatInputDraft";
import { LANGUAGE_OPTIONS, loadLanguageDictionary, translate } from "@/lib/i18n";

beforeAll(async () => {
  await Promise.all(LANGUAGE_OPTIONS.map(({ value }) => loadLanguageDictionary(value)));
});

describe("ChatInput recipients", () => {
  it.each(LANGUAGE_OPTIONS)("recognizes the displayed name in $value", ({ value }) => {
    const name = translate(value, "xiaoyaName");
    expect(resolveChatDraft("@" + name, null, false)).toEqual({ to: "assistant", text: "" });
    expect(resolveChatDraft("  ＠" + name + "：明早提醒我 ", null, true))
      .toEqual({ to: "assistant", text: "明早提醒我" });
  });
  it.each(["@小芽", "＠ 小芽，", "@ふたば、", "@SPROUT ", "@家庭助理 ", "家庭管家",
    "@小管家", "おうち係", "@ホームアシスタント", "おうちアシスタント", "Home Assistant: "])(
    "only resolves %s outside a whisper", (prefix) => {
      const text = prefix + "明天带伞";
      expect(resolveChatDraft(text, null, false)).toEqual({ to: "assistant", text: "明天带伞" });
      for (const memberId of ["recipient", "invalid-whisper", ""]) {
        expect(resolveChatDraft(text, memberId, true)).toEqual({ to: "whisper", memberId, text });
      }
    });
  it.each(["小芽长高了", "和 @小芽 打招呼", "@Sproutling", "ふたば", "Sprout"])(
    "preserves family text and explicit assistant selection for %s", (text) => {
      expect(resolveChatDraft(text, null, false)).toEqual({ to: "family", text });
      expect(resolveChatDraft(text, null, true)).toEqual({ to: "assistant", text });
    });
});

describe("ChatInput draft clearing", () => {
  it("keeps the typed draft when send returns false", () => {
    expect(shouldClearTextAfterSend(false)).toBe(false);
  });

  it("clears the typed draft for successful legacy send handlers", () => {
    expect(shouldClearTextAfterSend(true)).toBe(true);
    expect(shouldClearTextAfterSend(undefined)).toBe(true);
  });
});
