"use client";

import { useLayoutEffect, type MouseEvent } from "react";
import type { LocalSession } from "@/lib/authLocal";

type ListPage = "me" | "members";
type ReadingPosition = { family: string; member: string; top: number; expires: number };

// One short-lived position per list and tab. No names, search strings,
// private content or session tokens are written to storage or the URL.
const positions = new Map<ListPage, ReadingPosition>();

export function useListReturn(page: ListPage, session: LocalSession | null, ready: boolean) {
  const family = session?.family_id;
  const member = session?.member_id;
  useLayoutEffect(() => {
    if (!ready || !member || !family) return;
    const saved = positions.get(page);
    if (!saved) return;
    if (saved.member !== member || saved.family !== family || saved.expires < Date.now()) {
      positions.delete(page);
      return;
    }
    const frame = requestAnimationFrame(() => {
      positions.delete(page);
      window.scrollTo({ top: saved.top, behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [page, family, member, ready]);

  function remember() {
    if (!family || !member) return;
    positions.set(page, { member, family, top: window.scrollY, expires: Date.now() + 300000 });
  }

  function rememberLink(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target === "_blank" || link.origin !== window.location.origin) return;
    if (new URL(link.href).searchParams.get("from") === page) remember();
    else positions.delete(page);
  }
  return { remember, rememberLink };
}
