"use client";

import Link from "next/link";
import { useEntryLanguage } from "@/components/EntryLanguageProvider";

export const infoLabels = {
  zh: { privacy: "隐私政策", terms: "使用条款", support: "联系与数据申请" },
  ja: { privacy: "プライバシーポリシー", terms: "利用規約", support: "お問い合わせ" },
  en: { privacy: "Privacy policy", terms: "Terms of use", support: "Contact & data requests" },
};
export type InfoPage = keyof typeof infoLabels.ja;

export default function PublicInfoLinks({ current, newWindow = false }: { current?: InfoPage; newWindow?: boolean }) {
  const { language } = useEntryLanguage();
  const labels = infoLabels[language];
  return (
    <nav className="flex min-w-0 flex-wrap gap-x-4 text-sm font-semibold text-brand-800">
      {(["privacy", "terms", "support"] as const).filter(page => page !== current).map(page =>
        <Link key={page} href={`/${page}`} prefetch={false}
          target={newWindow ? "_blank" : undefined} rel={newWindow ? "noopener noreferrer" : undefined}
          className="inline-flex min-h-11 min-w-0 items-center rounded-md underline underline-offset-4 [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-brand-700">
          {labels[page]}
          {newWindow && <span className="sr-only">{({ zh: "（新窗口）", ja: "（別ウィンドウ）", en: " (new window)" })[language]}</span>}
        </Link>
      )}
    </nav>
  );
}
