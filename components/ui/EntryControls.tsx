"use client";

import { ArrowRightIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import Button from "./Button";
import FamilySetupStep from "./FamilySetupStep";
import { PageBackLink } from "./PageHeader";
import Xiaoya from "./Xiaoya";

export function EntryHeader({ title, subtitle, step, children }: {
  title: string;
  subtitle: string;
  step?: 1 | 2 | 3;
  children?: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <header className="entry-header text-center">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start">
        <PageBackLink href="/" label={t("authBackHome")} />
        <Xiaoya className="entry-mascot" pose={step ? "smile" : "wave"} loading="eager" />
        {step && <FamilySetupStep step={step} compact />}
      </div>
      <h1 className="page-title mt-3">{title}</h1>
      <p className="page-subtitle mt-2 text-balance">{subtitle}</p>
      {children}
    </header>
  );
}

export function EntrySubmit({ loading, disabled, children }: {
  loading: boolean;
  disabled?: boolean;
  children: string;
}) {
  return (
    <Button type="submit" size="lg" fullWidth loading={loading} disabled={disabled} className="entry-submit native-press">
      <span className="min-w-0">{children}</span>
      {!loading && <ArrowRightIcon aria-hidden="true" className="h-5 w-5 shrink-0" strokeWidth={2} />}
    </Button>
  );
}
