import { describe, expect, it } from "vitest";
import { monthWeekdays } from "./format";
import { JAPAN_HOLIDAYS } from "./japanHolidays";
import { localizedJapanHoliday } from "./localizedJapanHoliday";

describe("month grids and Japanese public holidays", () => {
  it("aligns both month grids with local Sunday through Saturday columns", () => {
    expect(monthWeekdays("ja")).toEqual(["日", "月", "火", "水", "木", "金", "土"]);
    expect(monthWeekdays("en")).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(monthWeekdays("zh")).toEqual(["周日", "周一", "周二", "周三", "周四", "周五", "周六"]);
  });

  it("preserves local dates and the original Japanese names for every listed holiday", () => {
    for (const holiday of Object.values(JAPAN_HOLIDAYS)) {
      const date = new Date(holiday.date + "T12:00:00");
      expect(localizedJapanHoliday(date, "ja")).toEqual(holiday);
      const english = localizedJapanHoliday(date, "en")!;
      const chinese = localizedJapanHoliday(date, "zh")!;
      expect(english.date).toBe(holiday.date);
      expect(chinese.date).toBe(holiday.date);
      expect(english.name + english.shortName).not.toMatch(/[\p{Script=Han}ぁ-ヿ]/u);
      expect(chinese.name + chinese.shortName).not.toMatch(/[ぁ-ヿ]/u);
      expect(chinese.shortName.length).toBeLessThanOrEqual(3);
      expect(english.shortName.length).toBeLessThanOrEqual(5);
    }
  });

  it("keeps localized titles distinct from compact labels without marking ordinary days", () => {
    const holiday = new Date(2027, 0, 11);
    expect(localizedJapanHoliday(holiday, "en")).toMatchObject({ name: "Coming of Age Day", shortName: "Age" });
    expect(localizedJapanHoliday(holiday, "zh")?.name).toBe("成人节");
    expect(localizedJapanHoliday(new Date(2027, 0, 2), "en")).toBeNull();
  });
});
