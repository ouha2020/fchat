import { translate, type Language } from "@/lib/i18n";

export function localDayNumber(date: Date): number {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export function formatTime(iso: string | Date, language: Language = "zh", today = localDayNumber(new Date())): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  const sameDay = localDayNumber(date) === today;

  const hh = date.getHours().toString().padStart(2, "0");
  const mm = date.getMinutes().toString().padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;

  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, "0");
  const d = date.getDate().toString().padStart(2, "0");
  return translate(language, "timeDate", {
    year: y,
    month: m,
    day: d,
    time: `${hh}:${mm}`,
  });
}

export function formatRelative(iso: string, language: Language = "zh"): string {
  const date = new Date(iso).getTime();
  const diff = Date.now() - date;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return translate(language, "timeJustNow");
  if (minutes < 60) {
    return translate(language, "timeMinutesAgo", { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate(language, "timeHoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return translate(language, "timeDaysAgo", { count: days });
  return formatTime(iso, language);
}

// Timeline cells share a small, bounded set of locale/format combinations.
const calendarPatterns = {
  time: { hour: "2-digit", minute: "2-digit" },
  day: { month: "numeric", day: "numeric" },
  dayShort: { month: "short", day: "numeric" },
  shortDate: { month: "2-digit", day: "2-digit" },
  dayTitle: { weekday: "short", month: "numeric", day: "numeric" },
  weekday: { weekday: "short" },
  month: { year: "numeric", month: "2-digit" },
  monthLong: { year: "numeric", month: "long" },
  weekdayLong: { weekday: "long" },
  fullDate: { year: "numeric", month: "2-digit", day: "2-digit" },
  chatDay: { year: "numeric", month: "short", day: "numeric", weekday: "short" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const calendarFormats = new Map<string, Intl.DateTimeFormat>();

// Only the day separator is on the first chat render. Its three fixed
// formats use the same local calendar fields as the row grouping logic.
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function chatDay(date: Date, language: string) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  const weekday = date.getDay();
  if (language === "en") return `${weekdays[weekday]}, ${months[month]} ${day}, ${year}`;
  const label = `${year}年${month + 1}月${day}日`;
  return language === "ja" ? `${label}(${"日月火水木金土"[weekday]})` : `${label}周${"日一二三四五六"[weekday]}`;
}

export function calendarLabel(value: string | Date, language: string, pattern: keyof typeof calendarPatterns) {
  const date = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) return "—";
  if (pattern === "chatDay" && date.getFullYear() > 0) return chatDay(date, language);
  const locale = language === "ja" ? "ja-JP" : language === "en" ? "en-US" : "zh-CN";
  const key = locale + "/" + pattern;
  let formatter = calendarFormats.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, calendarPatterns[pattern]);
    calendarFormats.set(key, formatter);
  }
  return formatter.format(date);
}

// Both month grids use Date.getDay() columns, starting on Sunday.
export function monthWeekdays(language: string) {
  return Array.from({ length: 7 }, (_, i) => calendarLabel(new Date(2026, 4, 17 + i), language, "weekday"));
}
