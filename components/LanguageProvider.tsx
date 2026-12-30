"use client";

import { useCallback, useMemo } from "react";
import { translate, type TranslationKey } from "@/lib/i18n";
import { useEntryLanguage } from "./EntryLanguageProvider";

// Member and account screens bring their full synchronous fallback with the
// route. Both hooks follow the same device language and dictionary load.
export function useLanguage() {
  const { language, languageReady } = useEntryLanguage();
  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => translate(language, key, vars),
    [language],
  );
  return useMemo(() => ({ language, languageReady, t }), [language, languageReady, t]);
}
