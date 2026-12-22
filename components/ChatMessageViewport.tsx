"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { observeChatMessage } from "@/lib/chatViewportObserver";

/** Keep message anchors and component state while deferring off-screen media and paint. */
export default function ChatMessageViewport({
  registerNode,
  messageId,
  forceActive = false,
  needsMedia = true,
  keepImageHeight = false,
  estimate,
  compactContent,
  children,
}: {
  registerNode: (node: HTMLDivElement | null) => void;
  messageId?: string;
  forceActive?: boolean;
  needsMedia?: boolean;
  keepImageHeight?: boolean;
  compactContent?: ReactNode;
  estimate?: string;
  children: (mediaActive: boolean) => ReactNode;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const restoreLink = useRef(false);
  const [focused, setFocused] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  const observe = needsMedia || compactContent != null;
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !observe) return;
    return observeChatMessage(element, {
      visibility: setNearViewport,
      // Do not turn the initial estimate into a permanent measurement.
      height: height => {
        if (!element.style.blockSize) setMeasuredHeight(height);
      },
    });
  }, [observe]);

  const attachNode = useCallback((node: HTMLDivElement | null) => {
    elementRef.current = node;
    registerNode(node);
  }, [registerNode]);

  // Short older rows start above the viewport. Expand inside the
  // observer buffer and use the measured height after leaving it again.
  // Retain real text for find-in-page and an accessible album link for Tab.
  const active = nearViewport || forceActive || focused;
  const compact = compactContent != null && !active && (measuredHeight !== null || estimate !== undefined);
  // Unmount the decoded bitmap off screen without shrinking the row back to
  // the generic loading height and shifting the reader's scroll position.
  const reserveHeight = keepImageHeight && !active && measuredHeight !== null;
  useLayoutEffect(() => {
    if (compact || !restoreLink.current) return;
    restoreLink.current = false;
    elementRef.current?.querySelector("a")?.focus({ preventScroll: true });
  }, [compact]);

  return (
    <div
      ref={attachNode}
      data-message-id={messageId}
      tabIndex={-1}
      className="[overflow-clip-margin:4px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      onFocusCapture={(event) => {
        restoreLink.current = compact && event.target !== event.currentTarget;
        setFocused(true);
      }}
      onBlurCapture={() => setFocused(false)}
      style={compact || reserveHeight ? {
        blockSize: measuredHeight ?? estimate,
        overflow: "clip",
        overflowWrap: "anywhere",
      } : measuredHeight !== null && !forceActive ? {
        contentVisibility: "auto",
        containIntrinsicBlockSize: `auto ${measuredHeight}px`,
      } : undefined}
    >
      {compact ? compactContent : children(active)}
    </div>
  );
}
