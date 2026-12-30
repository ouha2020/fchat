"use client";

import { useLanguage } from "@/components/LanguageProvider";
import PublicInfoLinks from "@/components/PublicInfoLinks";
import type { AgeChoice } from "@/lib/familySafety";

export function SafetyNotice() {
  const { t } = useLanguage();
  return (
    <details className="min-w-0 text-sm leading-relaxed text-stone-700">
      <summary className="min-h-11 cursor-pointer content-center rounded-lg font-semibold text-brand-800 focus-visible:ring-2 focus-visible:ring-brand-600">
        {t("safetyNotice")}
      </summary>
      <div className="space-y-2 pb-2 [overflow-wrap:anywhere]">
        <p className="whitespace-pre-line">{t("welcomePrivacyInfo")}</p>
        <p>{t("safetyData")}</p>
        <p>{t("safetyExit")}</p>
        <PublicInfoLinks newWindow />
      </div>
    </details>
  );
}

export function AdultConsent({ accepted, disabled, error, onChange }: {
  accepted: boolean;
  disabled: boolean;
  error: string | null;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      <SafetyNotice />
      <label className="relative flex min-h-11 cursor-pointer items-center gap-2 text-sm leading-relaxed text-stone-800">
        <input type="checkbox" checked={accepted} disabled={disabled} onChange={e => onChange(e.target.checked)}
          id="adult-consent" aria-required="true" aria-invalid={!!error} aria-describedby={error ? "consent-error" : undefined}
          className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        <span aria-hidden className="grid h-6 w-6 shrink-0 place-content-center rounded-md border border-stone-400 bg-white font-bold text-brand-950 peer-checked:border-brand-600 peer-checked:bg-brand-500 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-700 peer-focus-visible:ring-offset-2">{accepted ? "✓" : ""}</span>
        {t("safetyOwner")}
      </label>
      {error && <p id="consent-error" className="field-error-text" role="alert">{error}</p>}
    </div>
  );
}

export function JoinAgeChoice({ age, onChange, disabled }: {
  age: AgeChoice;
  onChange: (age: AgeChoice) => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="label">{t("safetyAge")}</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.85rem),1fr))] gap-1.5">
        {(["under12", "teen", "adult"] as const).map(band => (
          <button key={band} type="button" aria-pressed={age === band}
            onClick={() => { if (age !== band) onChange(band); }}
            className="min-h-11 rounded-xl border border-stone-300 bg-white px-1 py-2 text-sm font-semibold text-ink focus-visible:ring-2 focus-visible:ring-brand-700 aria-pressed:border-brand-700 aria-pressed:bg-brand-500">
            {t("safetyAge_" + band)}
          </button>
        ))}
      </div>
      {age === "under12" && <p role="status" className="warning-note mt-2">{t("safetyTooYoung")}</p>}
    </fieldset>
  );
}
