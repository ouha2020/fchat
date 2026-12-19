import { useLanguage } from "@/components/LanguageProvider";

export default function FamilySetupStep({ step }: { step: 1 | 2 | 3 }) {
  const { t } = useLanguage();
  return (
    <div className="flex w-full items-center gap-3 text-sm font-semibold text-brand-800">
      {t("accountFlowStep", { step })}
      <span className="flex min-w-0 flex-1 gap-1" aria-hidden="true">
        {[1, 2, 3].map((index) => (
          <span key={index} className={index <= step ? "h-1 flex-1 rounded bg-brand-600" : "h-1 flex-1 rounded bg-stone-200"} />
        ))}
      </span>
    </div>
  );
}
