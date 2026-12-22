"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { humanizeError } from "./errors";
import { translate, type Language, type TranslationKey } from "./i18n";

export type MemberLoadError = TranslationKey | { error: unknown; fallback: TranslationKey };

export function memberLoadMessage(issue: MemberLoadError | null, language: Language) {
  if (!issue) return null;
  if (typeof issue === "string") return translate(language, issue);
  return humanizeError(issue.error, language) || translate(language, issue.fallback);
}

// Background refreshes may outlive a locale change. Translate only when
// showing the toast without turning a language change into another read.
export function useRefreshError(language: Language) {
  const latest = useRef(language);
  useLayoutEffect(() => { latest.current = language; }, [language]);
  return useCallback((error: unknown, fallback: TranslationKey) =>
    humanizeError(error, latest.current) || translate(latest.current, fallback), []);
}
