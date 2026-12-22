"use client";

import { useState } from "react";

import type { LocalSession } from "@/lib/authLocal";
import { useCachedImage } from "@/lib/imageCache";

// Only mount cache subscriptions for an actual, in-range image.
export default function AvatarImage({ session, avatarRef, placeholder }: {
  session: LocalSession | null;
  avatarRef: string;
  placeholder: string;
}) {
  const { url } = useCachedImage(session, avatarRef);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || url === failedUrl) return placeholder;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className="block h-full w-full rounded-full object-cover"
      draggable={false} onError={() => setFailedUrl(url)} />
  );
}
