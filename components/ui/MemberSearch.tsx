import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "@/components/LanguageProvider";

export function matchesMember(name: string, query: string) {
  return name.normalize("NFKC").toLowerCase().includes(query.trim().normalize("NFKC").toLowerCase());
}

export default function MemberSearch({ value, onChange }: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useLanguage();
  return (
    <label className="relative block min-w-0">
      <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)}
        className="field member-search" autoComplete="off" spellCheck={false}
        aria-label={t("chatSelectPerson")} placeholder={t("chatSelectPerson")} />
    </label>
  );
}
