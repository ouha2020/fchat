"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { HomeIcon } from "@/components/ui/FamilyIcons";
import styles from "./Xiaoya.module.css";

type Pose = "rest" | "wave" | "smile";

// The three poses share one texture so a greeting never waits on a second download.
export default function Xiaoya({ className, pose = "rest", enter = false, loading = "lazy" }: {
  className: string;
  pose?: Pose;
  enter?: boolean;
  loading?: "lazy" | "eager";
}) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  return (
    <span className={`${styles.portrait} ${className}`} aria-hidden="true"
      data-pose={pose} data-enter={enter && ready} data-loading={enter && !ready && !failed}>
      {failed ? <HomeIcon className="h-full w-full" /> : (
        <span className={styles.actor}>
          {/* The pose strip must keep its intrinsic three-frame aspect ratio. */}
          <picture className="contents">
            <img src="/xiaoya-poses.webp" alt="" width={864} height={288} decoding="async"
              loading={enter ? "eager" : loading}
              draggable={false} className={styles.strip} onError={() => setFailed(true)}
              onLoad={enter ? () => setReady(true) : undefined} />
          </picture>
        </span>
      )}
    </span>
  );
}

// Selecting the assistant can focus the composer, but never sends anything.
export function XiaoyaGreeting({ onSpeak }: { onSpeak: () => void }) {
  const { t } = useLanguage();
  const [greeting, setGreeting] = useState<"enter" | "hello" | "rest">("enter");
  const reset = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reset.current), []);

  function greet() {
    window.clearTimeout(reset.current);
    setGreeting("hello");
    reset.current = window.setTimeout(() => setGreeting("rest"), 1500);
    onSpeak();
  }

  return (
    <button type="button" className={styles.greeting}
      aria-label={t("xiaoyaTalk")} title={t("xiaoyaTalk")}
      onMouseDown={(event) => event.preventDefault()} onClick={greet}
      data-hello={greeting === "hello"}>
      <Xiaoya className={styles.hero} enter={greeting === "enter"}
        pose={greeting === "hello" ? "smile" : "rest"} />
      <span className={styles.name} aria-live="polite" aria-atomic="true">
        {t(greeting === "hello" ? "xiaoyaHello" : "xiaoyaName")}
      </span>
    </button>
  );
}
