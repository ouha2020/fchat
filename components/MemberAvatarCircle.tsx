"use client";

import { lazy, Suspense } from "react";

import type { LocalSession } from "@/lib/authLocal";

const AvatarImage = lazy(() => import("./AvatarImage"));

interface Props {
  session: LocalSession | null;
  avatarRef: string | null;
  name: string;
  /** Shell size/colors/rounding, e.g. "h-11 w-11 rounded-full bg-slate-200 text-base text-slate-700". */
  className?: string;
  /** Set when the member's name is already visible right next to the avatar. */
  ariaHidden?: boolean;
  mediaActive?: boolean;
}

export default function MemberAvatarCircle({
  session,
  avatarRef,
  name,
  className = "",
  ariaHidden,
  mediaActive = true,
}: Props) {
  // Spread iterates code points, so emoji nicknames keep their first glyph
  // intact instead of a broken surrogate half.
  const placeholder = ([...name][0] ?? "?").toUpperCase();

  return (
    <div
      aria-hidden={ariaHidden}
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`}
    >
      {avatarRef && mediaActive
        ? <Suspense fallback={placeholder}>
            <AvatarImage session={session} avatarRef={avatarRef} placeholder={placeholder} />
          </Suspense>
        : placeholder}
    </div>
  );
}
