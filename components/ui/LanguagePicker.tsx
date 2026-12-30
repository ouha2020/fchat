"use client";

import { CheckIcon } from "@heroicons/react/24/outline";
import { useEntryLanguage } from "@/components/EntryLanguageProvider";
import { LANGUAGE_OPTIONS } from "@/lib/entryLanguage";

export default function LanguagePicker({ quiet = false }: { quiet?: boolean }) {
  const { t, preference, setLanguage } = useEntryLanguage();
  const choices = [{ value: "system" as const, label: t("languageSystem") }, ...LANGUAGE_OPTIONS];
  return (
    <div role="group" aria-label={t("settingsLanguage")}
      className={`grid grid-cols-2 gap-1 p-1 sm:grid-cols-4 ${quiet ? "rounded-2xl bg-white" : "rounded-xl bg-stone-100"}`}>
      {choices.map(({ value, label }) => (
        <button type="button" key={value} lang={value === "system" ? undefined : value} aria-pressed={value === preference}
          onClick={() => setLanguage(value)}
          className={`flex min-h-11 min-w-0 items-center justify-center gap-1 px-1 text-sm font-semibold text-stone-600 transition-colors aria-pressed:text-brand-950 ${quiet
            ? "rounded-xl hover:bg-stone-50 aria-pressed:bg-brand-100"
            : "rounded-lg hover:bg-white aria-pressed:bg-brand-500"}`}>
          {quiet && value === preference && <CheckIcon className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
        </button>
      ))}
    </div>
  );
}
