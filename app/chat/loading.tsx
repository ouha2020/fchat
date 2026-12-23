"use client";

import { useEntryLanguage } from "@/components/EntryLanguageProvider";

export default function ChatLoading() {
  const { t } = useEntryLanguage();
  return (
    <div role="status" className="m-auto px-4 text-center text-sm text-stone-600">
      {t("commonLoading")}
    </div>
  );
}
