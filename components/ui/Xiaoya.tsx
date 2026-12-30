"use client";

import { type CSSProperties, type ReactNode, useState } from "react";
import { HomeIcon } from "@/components/ui/FamilyIcons";
import { useXiaoyaChristmas } from "./useXiaoyaChristmas";
import styles from "./Xiaoya.module.css";

type Pose = "rest" | "wave" | "smile";

// The three poses share one texture so a greeting never waits on a second download.
export default function Xiaoya({
  className,
  pose = "rest",
  enter = false,
  loading = "lazy",
  fallback = <HomeIcon className="h-full w-full" />,
  children,
}: {
  className: string;
  pose?: Pose;
  enter?: boolean;
  loading?: "lazy" | "eager";
  fallback?: ReactNode;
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
      {failure === "default" ? fallback : (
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
