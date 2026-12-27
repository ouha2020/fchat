"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { LocalSession } from "../authLocal";
import { captureMessageCacheContext, isMessageContextCurrent } from "../messageCacheLifecycle";
import { isUuid } from "../security";

type Destination = { item: string | null; fromWorker?: boolean; inbox?: boolean; pending?: boolean };

// Normal pushes only invalidate data. An explicit tap or same-page URL change may move the UI.
export function useNoteOpen(session: LocalSession) {
  const params = useSearchParams();
  const search = params.toString();
  const previous = useRef(search);
  const [destination, setDestination] = useState<Destination>();
  useEffect(() => {
    if (search === previous.current) return;
    previous.current = search;
    const next = new URLSearchParams(search);
    if (next.has("item") || next.has("inbox") || next.has("pending")) {
      setDestination({ item: next.get("item"), inbox: next.has("inbox"), pending: next.has("pending") });
    } else {
      setDestination({ item: null });
    }
  }, [search]);

  useEffect(() => {
    const context = captureMessageCacheContext(session);
    function clicked(event: MessageEvent) {
      const data = event.data;
      if (data?.type !== "family-chat:notes-changed" || data.openedFromNotification !== true ||
          !isUuid(data.noteId) || data.familyId !== session.family_id || !isMessageContextCurrent(context)) return;
      event.ports?.[0]?.postMessage(true);
      setDestination({ item: data.noteId, fromWorker: true });
    }
    navigator.serviceWorker?.addEventListener("message", clicked);
    return () => navigator.serviceWorker?.removeEventListener("message", clicked);
  }, [session]);

  const confirmOpen = useCallback((target: Destination) => {
    if (target.fromWorker && target.item) {
      const query = new URLSearchParams({ item: target.item }).toString();
      previous.current = query;
      window.history.replaceState(null, "", "/notes?" + query);
    }
    setDestination(undefined);
  }, []);

  function clearUrl() {
    previous.current = "";
    window.history.replaceState(null, "", "/notes");
  }
  return { params, destination, confirmOpen, clearUrl };
}
