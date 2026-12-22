"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  getStoredLanguage,
  isLanguageLoaded,
  loadEntryLanguage,
  saveLanguage,
  ENTRY_ZH,
  translateWithFallback,
  type Language,
} from "@/lib/entryLanguage";

interface LanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: keyof typeof ENTRY_ZH, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export default function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>("zh");
  const requestedRef = useRef<Language>("zh");

  useEffect(() => {
    let active = true;
    const stored = getStoredLanguage();
    requestedRef.current = stored;
    if (stored === "zh" || isLanguageLoaded(stored)) {
      if (stored !== "zh") setLanguageState(stored);
      return;
    }
    void loadEntryLanguage(stored)
      .then(() => {
        if (active && requestedRef.current === stored) setLanguageState(stored);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : language;
  }, [language]);

  const value = useMemo<LanguageContextValue>(() => {
    const setLanguage = (next: Language) => {
      requestedRef.current = next;
      saveLanguage(next);
      if (isLanguageLoaded(next)) {
        setLanguageState(next);
        return;
      }
      void loadEntryLanguage(next)
        .then(() => {
          if (requestedRef.current === next) setLanguageState(next);
        })
        .catch(() => undefined);
    };
    return {
      language,
      setLanguage,
      t: (key, vars) => translateWithFallback(ENTRY_ZH, language, key, vars),
    };
  }, [language]);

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
