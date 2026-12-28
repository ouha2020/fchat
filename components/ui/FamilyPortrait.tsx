import { useId } from "react";
import type { FamilyRole } from "@/types/family";

export const WELCOME_ARTWORK = "/welcome-home-main.webp?v=p14";

// Windows in the original 853 × 1844 illustration. The edge masks keep the
// neighbouring faces and the phone out of the individual portraits.
const portraits = {
  father: {
    viewBox: "232 483 212 212",
    mask: "M232 483H444V604L411 610L363 657Q382 668 386 695H232Z",
  },
  mother: {
    viewBox: "446 478 220 220",
    mask: "M446 478H666V698H513Q517 676 529 665L506 647L495 621L472 608L446 605Z",
  },
  child: {
    viewBox: "356 604 172 172",
    mask: "M405 604H474L508 643L511 685L499 710L492 725L468 737Q507 740 528 776H402Q398 757 416 750L394 729L386 703L378 666L380 643Z",
  },
} satisfies Record<FamilyRole, { viewBox: string; mask: string }>;

export default function FamilyPortrait({ role }: { role: FamilyRole }) {
  const id = useId();
  const { viewBox, mask } = portraits[role];
  return (
    <svg viewBox={viewBox} width="100%" height="100%" aria-hidden="true" focusable="false">
      <clipPath id={id}><path d={mask} /></clipPath>
      <image href={WELCOME_ARTWORK} width="853" height="1844" clipPath={`url(#${id})`} />
    </svg>
  );
}
