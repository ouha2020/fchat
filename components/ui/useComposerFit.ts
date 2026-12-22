"use client";

import { useLayoutEffect, type RefObject } from "react";

// Older iOS versions ignore field-sizing. Measure the actual wrapped text,
// leaving line limits, padding and the short-screen rules to the same CSS.
export function useComposerFit(
  field: RefObject<HTMLTextAreaElement | null>,
  value: string,
  visible: boolean,
) {
  useLayoutEffect(() => {
    const node = field.current;
    if (!visible || !node || window.CSS?.supports("field-sizing", "content")) return;
    resizeComposer(node);
  }, [field, visible, value]);

  useLayoutEffect(() => {
    const node = field.current;
    if (!visible || !node || window.CSS?.supports("field-sizing", "content") ||
        typeof ResizeObserver === "undefined") return;
    let width: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width;
      if (!next || next === width) return;
      const initial = width === undefined;
      width = next;
      // The initial layout effect already sized this exact field.
      if (initial) return;
      resizeComposer(node);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [field, visible]);
}

function resizeComposer(node: HTMLTextAreaElement) {
  const scroll = node.scrollTop;
  node.style.height = "auto";
  if (node.value) {
    const border = node.offsetHeight - node.clientHeight;
    node.style.height = String(node.scrollHeight + border) + "px";
    node.scrollTop = scroll;
  }
}
