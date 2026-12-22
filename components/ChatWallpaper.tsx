"use client";

import { useLayoutEffect, type RefObject } from "react";
import type { LocalSession } from "@/lib/authLocal";
import { useCachedImage } from "@/lib/imageCache";

// Keep media subscriptions out of the text-only thread. The parent mounts
// this only while the current session can still see the source message.
export default function ChatWallpaper({ target, session, source, messageId }: {
  target: RefObject<HTMLDivElement | null>;
  session: LocalSession;
  source: string;
  messageId: string | null;
}) {
  const { url } = useCachedImage(session, source, { messageId });
  useLayoutEffect(() => {
    const node = target.current;
    if (!node || !url) return;
    node.style.backgroundImage = `linear-gradient(rgba(247, 246, 242, 0.78), rgba(247, 246, 242, 0.78)), url("${url}")`;
    return () => { node.style.removeProperty("background-image"); };
  }, [target, url]);
  return null;
}
