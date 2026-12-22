import { expect, it } from "vitest";
import { healthLabels } from "@/app/admin/system-health/dictionary";
import { loadLanguageDictionary, translate } from "./i18n";

it("keeps all admin labels out of general language bundles", async () => {
  const keys = Object.keys(healthLabels.zh).sort();
  expect(keys).toContain("healthCheck");
  expect(translate("en", "scheduleTitle")).toBe(translate("zh", "scheduleTitle"));
  for (const lang of ["zh", "ja", "en"] as const) {
    const common = await loadLanguageDictionary(lang);
    expect(Object.keys(healthLabels[lang]).sort()).toEqual(keys);
    expect(keys.every(key => !Object.hasOwn(common, key) && healthLabels[lang][key])).toBe(true);
    expect(translate(lang, "scheduleReminderSnoozed")).toBe(translate("zh", "scheduleReminderSnoozed"));
  }
});
