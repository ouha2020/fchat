"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { LANGUAGE_OPTIONS } from "@/lib/i18n";

export default function LanguagePicker() {
  const { t, language, setLanguage } = useLanguage();
  return (
    <div role="group" aria-label={t("settingsLanguage")} className="grid grid-cols-3 gap-1 rounded-xl bg-stone-100 p-1">
      {LANGUAGE_OPTIONS.map(({ value, label }) => (
        <button type="button" key={value} lang={value} aria-pressed={value === language}
          onClick={() => { if (value !== language) setLanguage(value); }}
          className="min-h-11 min-w-0 rounded-lg px-1 text-sm font-semibold text-stone-600 transition-colors hover:bg-white aria-pressed:bg-brand-500 aria-pressed:text-brand-950">
          {label}
        </button>
      ))}
    </div>
  );
}
