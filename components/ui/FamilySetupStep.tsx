import { useLanguage } from "@/components/LanguageProvider";

export default function FamilySetupStep({ step, compact = false }: { step: 1 | 2 | 3; compact?: boolean }) {
  const { t } = useLanguage();
  const description = t("accountFlowStep", { step });
  return (
    <div role="progressbar" aria-label={t("welcomeCreate")} aria-valuenow={step}
      aria-valuemin={0} aria-valuemax={3} aria-valuetext={description}
      className={`flex min-w-0 items-center text-sm font-semibold text-brand-800 ${compact
        ? "min-h-11 w-16 max-w-full flex-col justify-center justify-self-end gap-1.5 tabular-nums"
        : "w-full gap-3"}`}>
      <span>{compact ? `${step} / 3` : description}</span>
      <span className={`flex min-w-0 gap-1 ${compact ? "w-full" : "flex-1"}`} aria-hidden="true">
        {[1, 2, 3].map((index) => (
          <span key={index} className={index <= step ? "h-1 flex-1 rounded bg-brand-600" : "h-1 flex-1 rounded bg-stone-200"} />
        ))}
      </span>
    </div>
  );
}
