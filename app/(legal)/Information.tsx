"use client";

import Link from "next/link";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { useEntryLanguage } from "@/components/EntryLanguageProvider";
import PublicInfoLinks, { infoLabels, type InfoPage } from "@/components/PublicInfoLinks";
import type { Language } from "@/lib/entryLanguage";
import type { PublicOperator } from "@/lib/publicOperator";

export type InformationCopy = Record<Language, {
  intro: string;
  sections: [string, string][];
}>;

const labels = {
  ja: {
    version: "招待テスト用の案", operator: "運営者・連絡先", representative: "代表者",
    missing: "運営者情報は準備中です。", noEmail: "公開の窓口は準備中です。招待時に案内された連絡先があれば、そちらにご相談ください。",
    warning: "パスワード、招待コード、本人確認書類、家族の写真や会話は送らないでください。",
  },
  zh: {
    version: "邀请测试草案", operator: "运营方与联系方式", representative: "代表人",
    missing: "运营方资料尚未补齐。", noEmail: "公开联系邮箱尚未设置。如邀请时提供了联系渠道，请先通过该渠道咨询。",
    warning: "请勿发送密码、邀请码、身份证件、家庭照片或聊天内容。",
  },
  en: {
    version: "Invitation pilot draft", operator: "Operator and contact", representative: "Representative",
    missing: "Operator details are incomplete.", noEmail: "No public inbox is set up yet. If your invitation included a support contact, use that channel.",
    warning: "Do not send passwords, invitation codes, identity documents, family photos or conversations.",
  },
};

export default function Information({ page, copy, operator }: {
  page: InfoPage; copy: InformationCopy; operator: PublicOperator;
}) {
  const { language, languageReady, t } = useEntryLanguage();
  const text = labels[language];
  const content = copy[language];
  const contact = (
    <section className="section-card min-w-0 space-y-2 text-sm leading-6 text-stone-700" aria-labelledby="operator-heading">
      <h2 id="operator-heading" className="text-base font-bold text-ink">{text.operator}</h2>
      {operator.name && <p>{operator.name}</p>}
      {operator.representative && <p>{text.representative} · {operator.representative}</p>}
      {operator.address && <p>{operator.address}</p>}
      {(!operator.name || !operator.address) && <p>{text.missing}</p>}
      {operator.email
        ? <a href={`mailto:${operator.email}`} className="flex min-h-11 items-center font-semibold text-brand-800 underline underline-offset-4">{operator.email}</a>
        : <p>{text.noEmail}</p>}
      <p className="border-t border-stone-200 pt-2 font-medium">{text.warning}</p>
    </section>
  );

  return (
    <main aria-busy={!languageReady}
      className="app-page !max-w-xl gap-5 [overflow-wrap:anywhere] [@media(scripting:enabled)]:aria-busy:invisible">
      <header>
        <div className="flex items-center justify-between gap-2 text-sm">
          <Link href="/" prefetch={false} className="back-link">
            <ArrowLeftIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t("authBackHome")}
          </Link>
          <span className="font-semibold text-brand-800">Family Chat</span>
        </div>
        <h1 className="page-title mt-4">{infoLabels[language][page]}</h1>
        <p className="mt-1 text-sm text-stone-600">{text.version} · <time dateTime="2026-12-30">2026-12-30</time></p>
        <p className="mt-3 leading-7 text-ink">{content.intro}</p>
        <PublicInfoLinks current={page} />
      </header>
      {page === "support" && contact}
      <div className="divide-y divide-stone-200">
        {content.sections.map(([title, body]) => (
          <section key={title} className="py-5 first:pt-0 last:pb-0">
            <h2 className="text-lg font-bold text-ink">{title}</h2>
            <p className="mt-1.5 whitespace-pre-line leading-7 text-stone-700">{body}</p>
          </section>
        ))}
      </div>
      {page !== "support" && contact}
      <footer className="border-t border-stone-200 pt-2">
        <PublicInfoLinks current={page} />
      </footer>
    </main>
  );
}
