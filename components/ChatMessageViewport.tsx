"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { observeChatMessage } from "@/lib/chatViewportObserver";

/** Keep message anchors and component state while deferring off-screen media and paint. */
export default function ChatMessageViewport({
  scrollRoot,
  registerNode,
  messageId,
  forceActive = false,
  needsMedia = true,
  keepImageHeight = false,
  continuation,
  deferText,
  compactContent,
  compactClass,
  children,
}: {
  scrollRoot: RefObject<HTMLDivElement | null>;
  registerNode: (node: HTMLDivElement | null) => void;
  messageId?: string;
  forceActive?: boolean;
  needsMedia?: boolean;
  keepImageHeight?: boolean;
  compactContent?: ReactNode;
  compactClass: string;
  continuation?: boolean;
  deferText: boolean;
  children: (mediaActive: boolean) => ReactNode;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  // Recent rows stay expanded until their first intersection result.
  const [nearViewport, setNearViewport] = useState<boolean | undefined>(deferText ? false : undefined);
  const restoreLink = useRef(false);
  const [focused, setFocused] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  const attachNode = useCallback((node: HTMLDivElement | null) => {
    elementRef.current = node;
    registerNode(node);
  }, [registerNode]);

  // The compact row wraps the actual text. Its height follows the available
  // width and font size without mounting every bubble to measure it.
  const active = nearViewport === true || forceActive || focused;
  const compact = compactContent != null && !active && (deferText || nearViewport === false);
  // Unmount the decoded bitmap off screen without shrinking the row back to
  // the generic loading height and shifting the reader's scroll position.
  const reserveHeight = keepImageHeight && !active && measuredHeight !== null;
  const observe = needsMedia || compactContent != null;
  const measure = needsMedia && compactContent == null && !reserveHeight;
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !observe) return;
    return observeChatMessage(element, {
      visibility: setNearViewport,
      height: !measure ? undefined : height => {
        if (!element.style.blockSize) setMeasuredHeight(height);
      },
    }, scrollRoot.current ?? undefined);
  }, [observe, measure, scrollRoot]);

  useLayoutEffect(() => {
    if (compact || !restoreLink.current) return;
    restoreLink.current = false;
    elementRef.current?.querySelector("a")?.focus({ preventScroll: true });
  }, [compact]);

  return (
    <div
      ref={attachNode}
      data-message-id={messageId}
      data-continuation={continuation}
      data-compact-text={compact || undefined}
      tabIndex={-1}
      className={`[overflow-clip-margin:4px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${compact ? compactClass : ""}`}
      onFocusCapture={(event) => {
        restoreLink.current = compact && event.target !== event.currentTarget;
        setFocused(true);
      }}
      onBlurCapture={() => setFocused(false)}
      style={reserveHeight ? {
        blockSize: measuredHeight,
        overflow: "clip",
      } : !compact && measuredHeight !== null && !forceActive ? {
        contentVisibility: "auto",
        containIntrinsicBlockSize: `auto ${measuredHeight}px`,
      } : undefined}
    >
      {compact ? compactContent : children(active)}
    </div>
  );
}
