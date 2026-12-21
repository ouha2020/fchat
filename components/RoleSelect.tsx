"use client";

import Image from "next/image";
import { useId } from "react";

import { ROLE_OPTIONS, type FamilyRole } from "@/types/family";
import { useLanguage } from "@/components/LanguageProvider";

interface Props {
  value: FamilyRole | null;
  onChange: (role: FamilyRole) => void;
  errorId?: string;
  disabled?: boolean;
}

const ROLE_ICONS: Record<FamilyRole, string> = {
  father: "/ui-icons/role-father.png",
  mother: "/ui-icons/role-mother.png",
  child: "/ui-icons/role-child.png",
};

const ROLE_KEYS: Record<FamilyRole, "roleFather" | "roleMother" | "roleChild"> = {
  father: "roleFather",
  mother: "roleMother",
  child: "roleChild",
};

export default function RoleSelect({ value, onChange, errorId, disabled }: Props) {
  const name = useId();
  const { t } = useLanguage();
  return (
    <div
      className="grid grid-cols-3 gap-2 min-[390px]:gap-3"
      role="radiogroup"
      aria-label={t("homeSelectRole")}
      aria-required="true"
      aria-invalid={Boolean(errorId)}
      aria-describedby={errorId}
    >
      {ROLE_OPTIONS.map((opt) => {
        const active = value === opt.value;
        const label = t(ROLE_KEYS[opt.value]);
        return (
          <label key={opt.value} className="relative min-w-0">
            <input
              type="radio"
              name={name}
              disabled={disabled}
              value={opt.value}
              checked={active}
              onChange={() => onChange(opt.value)}
              aria-describedby={errorId}
              className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
            />
            <span
              className={`role-option relative flex h-full min-h-24 min-w-0 peer-disabled:opacity-60 flex-col items-center justify-center gap-1 rounded-2xl border-2 px-1.5 py-2 text-center transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-700 peer-focus-visible:ring-offset-2 ${
                active
                  ? "border-brand-500 bg-brand-50 text-brand-700 shadow-sm"
                  : "border-slate-200 bg-white text-slate-700 peer-hover:border-brand-200"
              }`}
            >
              {active ? (
                <span
                  className="absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-brand-950 shadow-sm"
                  aria-hidden="true"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-3.5 w-3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </span>
              ) : null}
              <Image
                src={ROLE_ICONS[opt.value]}
                alt=""
                width={48}
                height={48}
                sizes="48px"
                className="h-11 w-11 object-contain min-[390px]:h-12 min-[390px]:w-12"
              />
              <span className="role-name max-w-full break-words text-sm font-medium leading-5">
                {label}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
