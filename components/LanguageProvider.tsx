"use client";

import { useCallback, useMemo } from "react";
import { translate, type TranslationKey } from "@/lib/i18n";
import { useEntryLanguage } from "./EntryLanguageProvider";

// Member and account screens bring their full synchronous fallback with the
// route. Both hooks use the same selection, persisted language and locale load.
export function useLanguage() {
  const { language, languageReady, setLanguage } = useEntryLanguage();
  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => translate(language, key, vars),
    [language],
  );
  return useMemo(() => ({ language, languageReady, setLanguage, t }), [language, languageReady, setLanguage, t]);
}
