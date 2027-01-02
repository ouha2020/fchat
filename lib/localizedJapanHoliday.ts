import type { Language } from "./i18n";
import { getJapanHoliday, type JapanHoliday } from "./japanHolidays";

// Keep translated labels outside the generated Cabinet Office date table.
// Each pair contains a full name and the small label used inside month cells.
type Label = [name: string, shortName: string];
const labels: Record<string, { zh: Label; en: Label }> = {
  "元日": { zh: ["元旦", "元旦"], en: ["New Year’s Day", "NYD"] },
  "成人の日": { zh: ["成人节", "成人节"], en: ["Coming of Age Day", "Age"] },
  "建国記念の日": { zh: ["建国纪念日", "建国"], en: ["National Foundation Day", "Nat’l"] },
  "天皇誕生日": { zh: ["天皇诞辰", "天皇"], en: ["Emperor’s Birthday", "Emp."] },
  "春分の日": { zh: ["春分日", "春分"], en: ["Vernal Equinox Day", "Equ."] },
  "昭和の日": { zh: ["昭和日", "昭和"], en: ["Showa Day", "Shō"] },
  "憲法記念日": { zh: ["宪法纪念日", "宪法"], en: ["Constitution Memorial Day", "Law"] },
  "みどりの日": { zh: ["绿之日", "绿之日"], en: ["Greenery Day", "Green"] },
  "こどもの日": { zh: ["儿童节", "儿童节"], en: ["Children’s Day", "Kids"] },
  "休日": { zh: ["休息日", "休"], en: ["Public holiday", "Off"] },
  "海の日": { zh: ["海之日", "海之日"], en: ["Marine Day", "Sea"] },
  "山の日": { zh: ["山之日", "山之日"], en: ["Mountain Day", "Mt."] },
  "敬老の日": { zh: ["敬老日", "敬老"], en: ["Respect for the Aged Day", "Sr."] },
  "秋分の日": { zh: ["秋分日", "秋分"], en: ["Autumnal Equinox Day", "Equ."] },
  "スポーツの日": { zh: ["体育日", "体育"], en: ["Sports Day", "Sport"] },
  "文化の日": { zh: ["文化日", "文化"], en: ["Culture Day", "Art"] },
  "勤労感謝の日": { zh: ["勤劳感谢日", "勤劳"], en: ["Labor Thanksgiving Day", "Labor"] },
};

export function localizedJapanHoliday(date: Date, language: Language): JapanHoliday | null {
  const holiday = getJapanHoliday(date);
  if (!holiday || language === "ja") return holiday;
  const label = labels[holiday.name]?.[language];
  return label ? { date: holiday.date, name: label[0], shortName: label[1] } : holiday;
}
