"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { observeChatMessage } from "@/lib/chatViewportObserver";

/** Keep message anchors and component state while deferring off-screen media and paint. */
export default function ChatMessageViewport({
  registerNode,
  messageId,
  forceActive = false,
  estimate,
  compactContent,
  children,
}: {
  registerNode: (node: HTMLDivElement | null) => void;
  messageId?: string;
  forceActive?: boolean;
  compactContent?: ReactNode;
  estimate?: string;
  children: (mediaActive: boolean) => ReactNode;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const [nearViewport, setNearViewport] = useState<boolean | null>(null);
  const restoreLink = useRef(false);
  const [focused, setFocused] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    return observeChatMessage(element, {
      visibility: setNearViewport,
      height: setMeasuredHeight,
    });
  }, []);

  const attachNode = useCallback((node: HTMLDivElement | null) => {
    elementRef.current = node;
    registerNode(node);
  }, [registerNode]);

  // New short historical rows start above the viewport. Expand inside the
  // observer buffer and use the measured height after leaving it again.
  // Retain real text for find-in-page and an accessible album link for Tab.
  const compact = compactContent != null && !forceActive && !focused &&
    nearViewport !== true && (measuredHeight !== null || estimate !== undefined);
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
      style={compact ? {
        blockSize: measuredHeight ?? estimate,
        overflow: "clip",
        overflowWrap: "anywhere",
      } : measuredHeight !== null && !forceActive ? {
        contentVisibility: "auto",
        containIntrinsicBlockSize: `auto ${measuredHeight}px`,
      } : undefined}
    >
      {compact ? compactContent : children(Boolean(nearViewport || forceActive || focused))}
    </div>
  );
}
