"use client";

import { useRouter } from "next/navigation";
import { useRef } from "react";

// Reserve bandwidth for the current view. The href works even when the
// visitor taps before hydration or a route has not finished warming.
export function useIntentLink(canWarm?: () => boolean) {
  const router = useRouter();
  const warmed = useRef(new Set<string>());
  return (href: string) => {
    const warm = () => {
      if (warmed.current.has(href) || (canWarm && !canWarm())) return;
      warmed.current.add(href);
      router.prefetch(href);
    };
    return { href, prefetch: false as const, onMouseEnter: warm, onPointerDown: warm, onFocus: warm };
  };
}
