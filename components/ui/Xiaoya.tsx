"use client";

import { type CSSProperties, type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { HomeIcon } from "@/components/ui/FamilyIcons";
import { useXiaoyaChristmas } from "./useXiaoyaChristmas";
import styles from "./Xiaoya.module.css";

type Pose = "rest" | "wave" | "smile";

// The three poses share one texture so a greeting never waits on a second download.
export default function Xiaoya({ className, pose = "rest", enter = false, loading = "lazy", children }: {
  className: string;
  pose?: Pose;
  enter?: boolean;
  loading?: "lazy" | "eager";
  children?: ReactNode;
}) {
  const [failure, setFailure] = useState<"christmas" | "default" | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const christmas = useXiaoyaChristmas() && !failure;
  const sprite = christmas ? "/ui-icons/xiaoya-christmas.webp" : "/xiaoya-poses.webp";
  return (
    <span className={`${styles.portrait} ${className}`} aria-hidden="true"
      data-christmas={christmas || undefined} data-pose={pose}
      data-enter={enter && !!loaded} data-loading={enter && !loaded && failure !== "default"}>
      {failure === "default" ? <HomeIcon className="h-full w-full" /> : (
        <span className={styles.actor} style={{ "--xiaoya-sprite": `url(${sprite})` } as CSSProperties}>
          {loaded === sprite && children}
          {/* The pose strip must keep its intrinsic three-frame aspect ratio. */}
          <picture className="contents">
            <img src={sprite} alt="" width={864} height={288} decoding="async"
              loading={enter ? "eager" : loading}
              draggable={false} className={styles.strip}
              onError={() => setFailure(christmas ? "christmas" : "default")}
              onLoad={enter || children !== undefined ? () => setLoaded(sprite) : undefined} />
          </picture>
        </span>
      )}
    </span>
  );
}

type Gesture = "blink" | "double" | "sway" | "tilt";

// Only the chat header mounts this timer. It never calls the assistant or
// reads a draft. Realtime updates must not restart the idle countdown.
function IdleGesture({ composerBusy }: { composerBusy: () => boolean }) {
  const busy = useEffectEvent(composerBusy);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    let timer: number | undefined;
    let moving = false;
    let idleSince = 0;
    let delay = 0;

    function wait() {
      window.clearTimeout(timer);
      if (moving) {
        moving = false;
        setGesture(null);
      }
      if (motion.matches && document.visibilityState === "visible") {
        idleSince = performance.now();
        delay = 5000 + Math.random() * 4000;
        timer = window.setTimeout(play, delay);
      }
    }
    // Avoid replacing the timer on every scroll frame or keystroke.
    function activity() {
      if (moving) wait();
      else idleSince = performance.now();
    }
    function play() {
      if (!motion.matches || document.visibilityState !== "visible" || busy()) return wait();
      const remaining = idleSince + delay - performance.now();
      if (remaining > 0) {
        timer = window.setTimeout(play, Math.ceil(remaining));
        return;
      }
      const roll = Math.random();
      const next = roll < 0.45 ? "blink" : roll < 0.6 ? "double" : roll < 0.86 ? "sway" : "tilt";
      moving = true;
      setGesture(next);
      timer = window.setTimeout(wait, { blink: 360, double: 800, sway: 2100, tilt: 2300 }[next]);
    }

    const events = ["pointerdown", "keydown", "compositionstart", "input", "wheel", "scroll"];
    for (const event of events) document.addEventListener(event, activity, { capture: true, passive: true });
    document.addEventListener("visibilitychange", wait);
    motion.addEventListener("change", wait);
    wait();
    return () => {
      window.clearTimeout(timer);
      for (const event of events) document.removeEventListener(event, activity, true);
      document.removeEventListener("visibilitychange", wait);
      motion.removeEventListener("change", wait);
    };
  }, []);

  return gesture ? (
    <span className={styles.idle} data-motion={gesture}>
      <svg className={styles.eyes} viewBox="0 0 288 288">
        <g fill="#f9caa8">
          <ellipse cx="109" cy="148" rx="11" ry="11.5" />
          <ellipse cx="179" cy="145.5" rx="11" ry="11.5" />
        </g>
        <path d="M101 151 Q109 144 117 151 M171 148.5 Q179 141.5 187 148.5"
          fill="none" stroke="#64311d" strokeWidth="3.4" strokeLinecap="round" />
      </svg>
    </span>
  ) : null;
}

// Selecting the assistant can focus the composer, but never sends anything.
export function XiaoyaGreeting({ onSpeak, paused, composerBusy }: {
  onSpeak: () => void;
  paused: boolean;
  composerBusy: () => boolean;
}) {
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
        pose={greeting === "hello" ? "smile" : "rest"}>
        {greeting !== "hello" && !paused && <IdleGesture composerBusy={composerBusy} />}
      </Xiaoya>
      <span className={styles.name} aria-live="polite" aria-atomic="true">
        {t(greeting === "hello" ? "xiaoyaHello" : "xiaoyaName")}
      </span>
    </button>
  );
}
