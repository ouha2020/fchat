import { translate, type Language } from "@/lib/i18n";

export function formatTime(iso: string, language: Language = "zh"): string {
  const date = new Date(iso);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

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

export function calendarLabel(value: string | Date, language: string, pattern: keyof typeof calendarPatterns) {
  const date = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) return "—";
  const locale = language === "ja" ? "ja-JP" : language === "en" ? "en-US" : "zh-CN";
  const key = locale + "/" + pattern;
  let formatter = calendarFormats.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, calendarPatterns[pattern]);
    calendarFormats.set(key, formatter);
  }
  return formatter.format(date);
}
