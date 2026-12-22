import { describe, expect, it } from "vitest";
import { calendarLabel } from "./format";

describe("chat day separators", () => {
  it.each([["zh", "zh-CN"], ["ja", "ja-JP"], ["en", "en-US"]])(
    "matches the local calendar in %s across the leap year and both year boundaries",
    (language, locale) => {
      const reference = new Intl.DateTimeFormat(locale, {
        year: "numeric", month: "short", day: "numeric", weekday: "short",
      });
      for (let day = 0; day <= 367; day++) {
        const date = new Date(2024, 0, day, day % 2 ? 0 : 23, 45);
        expect(calendarLabel(date, language, "chatDay")).toBe(reference.format(date));
        expect(calendarLabel(date.toISOString(), language, "chatDay")).toBe(reference.format(date));
      }
    },
  );

  it("keeps the invalid date placeholder and Chinese fallback", () => {
    expect(calendarLabel("", "ja", "chatDay")).toBe("—");
    expect(calendarLabel(new Date(2026, 9, 4), "unknown", "chatDay")).toBe("2026年10月4日周日");
  });
});
