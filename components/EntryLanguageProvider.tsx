"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  detectBrowserLanguage,
  getLanguagePreference,
  isLanguageLoaded,
  LANGUAGE_STORAGE_KEY,
  loadEntryLanguage,
  saveLanguage,
  ENTRY_ZH,
  translateWithFallback,
  type Language,
  type LanguagePreference,
} from "@/lib/entryLanguage";

interface LanguageContextValue {
  language: Language;
  preference: LanguagePreference;
  languageReady: boolean;
  setLanguage: (preference: LanguagePreference) => void;
  t: (key: keyof typeof ENTRY_ZH, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export default function LanguageProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<LanguagePreference>("system");
  const [resolved, setResolved] = useState<Language | null>(null);
  const language = resolved ?? "zh";
  const requestedRef = useRef<Language | null>(null);
  const preferenceRef = useRef<LanguagePreference>("system");

  const applyPreference = useCallback((next: LanguagePreference) => {
    preferenceRef.current = next;
    setPreference(next);
    const target = next === "system" ? detectBrowserLanguage() : next;
    if (requestedRef.current === target) return;
    requestedRef.current = target;
    if (isLanguageLoaded(target)) {
      setResolved(target);
      return;
    }
    void loadEntryLanguage(target)
      .then(() => {
        if (requestedRef.current === target) setResolved(target);
      })
      .catch(() => {
        if (requestedRef.current !== target) return;
        requestedRef.current = null;
        setResolved(current => current ?? "zh");
      });
  }, []);

  useEffect(() => {
    const syncPreference = () => applyPreference(getLanguagePreference());
    const syncDevice = () => {
      if (document.visibilityState === "visible") applyPreference(preferenceRef.current);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_STORAGE_KEY || event.key === null) syncPreference();
    };
    syncPreference();
    // Installed PWAs can miss languagechange while suspended in the background.
    window.addEventListener("languagechange", syncDevice);
    window.addEventListener("pageshow", syncDevice);
    document.addEventListener("visibilitychange", syncDevice);
    window.addEventListener("storage", onStorage);
    return () => {
      requestedRef.current = null;
      window.removeEventListener("languagechange", syncDevice);
      window.removeEventListener("pageshow", syncDevice);
      document.removeEventListener("visibilitychange", syncDevice);
      window.removeEventListener("storage", onStorage);
    };
  }, [applyPreference]);

  useLayoutEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : language;
  }, [language]);

  const setLanguage = useCallback((next: LanguagePreference) => {
    saveLanguage(next);
    applyPreference(next);
  }, [applyPreference]);

  const value = useMemo<LanguageContextValue>(() => ({
    language,
    preference,
    languageReady: resolved !== null,
    setLanguage,
    t: (key, vars) => translateWithFallback(ENTRY_ZH, language, key, vars),
  }), [language, preference, resolved, setLanguage]);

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
