"use client";

import { useEntryLanguage } from "./EntryLanguageProvider";
import Xiaoya from "./ui/Xiaoya";

const loadingKeys = {
  home: "loadingHome",
  schedule: "loadingSchedule",
  profile: "loadingProfile",
  members: "loadingMembers",
  album: "loadingAlbum",
} as const;

interface AppLoadingProps {
  message?: string;
  tone?: keyof typeof loadingKeys;
}

export default function AppLoading({
  message,
  tone = "home",
}: AppLoadingProps) {
  const { t, languageReady } = useEntryLanguage();
  const displayMessage = languageReady ? (message ?? t(loadingKeys[tone])) : "";

  return (
    <main
      className="app-loading-screen"
      role="status"
      aria-live="polite"
      aria-label={displayMessage || "Family Chat"}
    >
      <div className="app-loading-bg" aria-hidden>
        <span className="app-loading-branch app-loading-branch-left" />
        <span className="app-loading-branch app-loading-branch-right" />
      </div>

      <section className="app-loading-panel" aria-hidden>
        <div className="app-loading-mark">
          <Xiaoya className="h-full w-full" pose="wave" loading="eager" fallback={null} />
        </div>

        <div className="mt-5 text-center">
          <p className="text-[28px] font-black tracking-normal text-brand-950">
            Family Chat
          </p>
          <p className="mt-2 min-h-6 text-sm font-medium leading-6 text-slate-600">
            {displayMessage}
          </p>
        </div>

        <div className="mt-8 flex items-end justify-center gap-2" aria-hidden>
          <span className="app-loading-dot" />
          <span className="app-loading-dot" />
          <span className="app-loading-dot" />
        </div>
      </section>

      <span className="sr-only">{displayMessage}</span>
    </main>
  );
}
