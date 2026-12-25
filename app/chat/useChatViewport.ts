"use client";

import { useEffect, useRef, useState } from "react";

export function useChatViewport(cancelBottomScroll: () => void) {
  const [keyboardRaised, setKeyboardRaised] = useState(false);
  const isIOSRef = useRef(false);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const previous = {
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      chatViewportHeight: html.style.getPropertyValue("--chat-viewport-height"),
      bodyOverflow: body.style.overflow,
      bodyHeight: body.style.height,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
    };
    const visualViewport = window.visualViewport;

    isIOSRef.current =
      /iP(ad|hone|od)/.test(window.navigator.userAgent) ||
      (window.navigator.platform === "MacIntel" &&
        window.navigator.maxTouchPoints > 1);

    let viewportFrame = 0;
    let settleTimer = 0;
    let lastViewportHeight = 0;
    let lastKeyboardRaised: boolean | undefined;

    const applyViewportHeight = () => {
      viewportFrame = 0;
      const rawHeight = visualViewport?.height ?? window.innerHeight;
      if (document.hidden || !Number.isFinite(rawHeight) || rawHeight <= 0) return;
      // Only collapse the shortcuts when the on-screen keyboard occupies the
      // viewport. A hardware keyboard, landscape or zoom keeps them available.
      const raised = visualViewport?.scale === 1 && window.innerHeight - rawHeight > 100;
      if (lastKeyboardRaised !== raised) {
        lastKeyboardRaised = raised;
        setKeyboardRaised(raised);
      }
      // In landscape the keyboard can leave less than 320px of usable space.
      const height = Math.max(raised ? 1 : 320, Math.round(rawHeight));
      if (height === lastViewportHeight) return;
      lastViewportHeight = height;
      html.style.setProperty("--chat-viewport-height", `${height}px`);
    };

    const updateViewportHeight = () => {
      if (viewportFrame || document.hidden) return;
      viewportFrame = window.requestAnimationFrame(applyViewportHeight);
    };

    const updateAfterTransition = () => {
      window.clearTimeout(settleTimer);
      if (document.hidden) {
        window.cancelAnimationFrame(viewportFrame);
        viewportFrame = 0;
        return;
      }
      updateViewportHeight();
      // WebKit can report pre-transition dimensions on focus and BFCache restore.
      settleTimer = window.setTimeout(updateViewportHeight, 250);
    };
    const onFieldFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) {
        updateAfterTransition();
      }
    };

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.height = "var(--chat-viewport-height, 100dvh)";
    body.style.overscrollBehavior = "none";
    updateViewportHeight();
    const controller = new AbortController();
    const { signal } = controller;
    visualViewport?.addEventListener("resize", updateViewportHeight, { signal });
    visualViewport?.addEventListener("scroll", updateViewportHeight, { signal });
    window.addEventListener("resize", updateViewportHeight, { signal });
    window.addEventListener("orientationchange", updateAfterTransition, { signal });
    window.addEventListener("pageshow", updateAfterTransition, { signal });
    document.addEventListener("visibilitychange", updateAfterTransition, { signal });
    document.addEventListener("focusin", onFieldFocus, { signal });
    document.addEventListener("focusout", onFieldFocus, { signal });

    return () => {
      controller.abort();
      cancelBottomScroll();
      if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
      window.clearTimeout(settleTimer);
      if (previous.chatViewportHeight) {
        html.style.setProperty(
          "--chat-viewport-height",
          previous.chatViewportHeight,
        );
      } else {
        html.style.removeProperty("--chat-viewport-height");
      }
      html.style.overflow = previous.htmlOverflow;
      html.style.overscrollBehavior = previous.htmlOverscrollBehavior;
      body.style.overflow = previous.bodyOverflow;
      body.style.height = previous.bodyHeight;
      body.style.overscrollBehavior = previous.bodyOverscrollBehavior;
    };
  }, [cancelBottomScroll]);

  return { keyboardRaised, isIOSRef };
}
