"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  detectBrowserLanguage,
  isLanguageLoaded,
  loadEntryLanguage,
  ENTRY_ZH,
  translateWithFallback,
  type Language,
} from "@/lib/entryLanguage";

interface LanguageContextValue {
  language: Language;
  languageReady: boolean;
  t: (key: keyof typeof ENTRY_ZH, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export default function LanguageProvider({ children }: { children: ReactNode }) {
  const [resolved, setResolved] = useState<Language | null>(null);
  const language = resolved ?? "zh";

  useEffect(() => {
    // A dictionary can finish loading after the device has changed language again.
    let requested: Language | null = null;
    const syncDevice = () => {
      const target = detectBrowserLanguage();
      if (requested === target) return;
      requested = target;
      if (isLanguageLoaded(target)) {
        setResolved(target);
        return;
      }
      void loadEntryLanguage(target)
        .then(() => {
          if (requested === target) setResolved(target);
        })
        .catch(() => {
          if (requested !== target) return;
          requested = null;
          setResolved(current => current ?? "zh");
        });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") syncDevice();
    };
    syncDevice();
    // Installed PWAs can miss languagechange while suspended in the background.
    window.addEventListener("languagechange", syncDevice);
    window.addEventListener("pageshow", syncDevice);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      requested = null;
      window.removeEventListener("languagechange", syncDevice);
      window.removeEventListener("pageshow", syncDevice);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useLayoutEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : language;
  }, [language]);

  const value = useMemo<LanguageContextValue>(() => ({
    language,
    languageReady: resolved !== null,
    t: (key, vars) => translateWithFallback(ENTRY_ZH, language, key, vars),
  }), [language, resolved]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useEntryLanguage(): LanguageContextValue {
  const value = useContext(LanguageContext);
  if (!value) {
    throw new Error("useLanguage must be used inside LanguageProvider");
  }
  return value;
}
