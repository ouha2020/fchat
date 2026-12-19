"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { useLanguage } from "@/components/LanguageProvider";
import { useDialog } from "@/components/Dialog";
import { loadSession, type LocalSession } from "@/lib/authLocal";
import { setChatBackground } from "@/lib/chatBackground";
import { getMessageById } from "@/lib/messageService";
import { useCachedImage } from "@/lib/imageCache";
import { safeHttpUrl } from "@/lib/security";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";

export default function ImagePreviewPage() {
  return (
    <Suspense
      fallback={
        <main className="fixed inset-0 z-50 bg-black" aria-label="Loading image preview" />
      }
    >
      <ImagePreviewContent />
    </Suspense>
  );
}

function ImagePreviewContent() {
  const [attempt, setAttempt] = useState(0);
  const params = useSearchParams();
  return <ImageViewer key={JSON.stringify([params.get("mid"), attempt])} onRetry={() => setAttempt((n) => n + 1)} />;
}

function ImageViewer({ onRetry }: { onRetry: () => void }) {
  const router = useRouter();
  const { t } = useLanguage();
  const dialog = useDialog();
  const searchParams = useSearchParams();
  const messageId = searchParams.get("mid")?.trim() ?? null;
  const legacySrc = safeHttpUrl(searchParams.get("src")?.trim() ?? "");
  const lastTouchAtRef = useRef(0);
  const confirming = useRef(false);
  const [session, setSession] = useState<LocalSession | null>(null);
  const [mediaRef, setMediaRef] = useState<string | null>(messageId ? null : legacySrc);
  const [privatePhoto, setPrivatePhoto] = useState(false);
  // Distinguishes "still figuring out which image to show" from "there is
  // conclusively nothing to show" so the error screen doesn't flash while
  // the message lookup and URL signing are in flight.
  const [refMissing, setRefMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const media = useCachedImage(session, mediaRef, {
    messageId,
  });
  const [decodeFailed, setDecodeFailed] = useState(false);
  const src = decodeFailed ? null : media.url;

  useEffect(() => {
    setRefMissing(false);
    const currentSession = loadSession();
    setSession(currentSession);
    if (!messageId || !currentSession) {
      setMediaRef(messageId ? null : legacySrc);
      if (messageId || !legacySrc) setRefMissing(true);
      return;
    }
    let cancelled = false;
    const context = captureMessageCacheContext(currentSession);
    getMessageById(currentSession, messageId)
      .then((message) => {
        if (cancelled || !isMessageContextCurrent(context)) return;
        const ref =
          message?.message_type === "image" && !message.deleted_at
            ? message.image_url
            : null;
        setPrivatePhoto(!!message?.recipient_member_id);
        setMediaRef(ref);
        if (!ref) setRefMissing(true);
      })
      .catch(() => {
        if (cancelled || !isMessageContextCurrent(context)) return;
        setMediaRef(null);
        setRefMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [legacySrc, messageId]);

  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[aria-modal="true"]')) return;
      if (window.history.length > 1) router.back();
      else router.push("/chat");
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [router]);

  function handleBack() {
    if (window.history.length > 1) {
      router.back();
      return;
    }
    router.push("/chat");
  }

  async function handleSetBackground() {
    if (!mediaRef || confirming.current) return;
    if (!session) {
      setNotice(t("previewNeedSession"));
      return;
    }
    const context = captureMessageCacheContext(session);
    confirming.current = true;
    try {
      const ok = await dialog.confirm({
        title: t("previewSetBackground"),
        message: t(privatePhoto ? "privateWallpaperNote" : "previewSetBackgroundConfirm"),
      });
      if (!ok || !isMessageContextCurrent(context)) return;
      const saved = setChatBackground(session.family_id, mediaRef, messageId, session.member_id);
      setNotice(t(saved ? "previewBackgroundSet" : "wallpaperFailed"));
    } finally {
      confirming.current = false;
    }
  }

  function handlePreviewTouchEnd(e: React.TouchEvent<HTMLImageElement>) {
    if (e.touches.length > 0 || e.changedTouches.length > 1) {
      lastTouchAtRef.current = 0;
      return;
    }
    const now = Date.now();
    if (now - lastTouchAtRef.current <= 320) {
      e.preventDefault();
      lastTouchAtRef.current = 0;
      handleSetBackground();
      return;
    }
    lastTouchAtRef.current = now;
  }

  return (
    <main className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-black text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 to-transparent px-4 pb-12 pt-4">
        <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex min-h-11 items-center rounded-full bg-white/15 px-3 py-2 text-sm font-medium text-white backdrop-blur transition hover:bg-white/20 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
            aria-label={t("previewBack")}
          >
            {t("previewBack")}
          </button>
          {src ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSetBackground}
                className="inline-flex min-h-11 items-center rounded-full bg-white/15 px-3 py-2 text-sm font-medium text-white backdrop-blur transition hover:bg-white/20 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                aria-label={t("previewSetBackground")}
              >
                {t("previewSetBackground")}
              </button>
              <a
                href={src}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center rounded-full bg-white/15 px-3 py-2 text-sm font-medium text-white backdrop-blur transition hover:bg-white/20 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                aria-label={t("previewOpenOriginal")}
              >
                {t("previewOpenOriginal")}
              </a>
            </div>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div className="pointer-events-none absolute inset-x-0 top-20 z-10 flex justify-center px-4">
          <div role="status" className="max-w-full break-words rounded-xl bg-black/70 px-4 py-2 text-sm font-medium text-white">
            {notice}
          </div>
        </div>
      ) : null}

      {src ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            onError={() => setDecodeFailed(true)}
            alt={t("previewAlt")}
            className="max-h-[100dvh] max-w-[100vw] object-contain"
            draggable={false}
            onDoubleClick={handleSetBackground}
            onTouchEnd={handlePreviewTouchEnd}
          />
        </div>
      ) : decodeFailed || refMissing || (mediaRef !== null && media.status === "error") ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <div>
            <h1 className="text-lg font-semibold">{t("previewErrorTitle")}</h1>
            <p className="mt-2 text-sm text-white/70">{t("previewErrorBody")}</p>
          </div>
          <button type="button" className="btn-primary" onClick={onRetry}>{t("chatRetry")}</button>
          <Link
            href="/chat"
            className="rounded-full bg-white px-5 py-2.5 text-sm font-medium text-slate-900 transition hover:bg-white/90"
          >
            {t("previewBackChat")}
          </Link>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center px-6">
          <p className="text-sm text-white/70">{t("commonLoading")}</p>
        </div>
      )}
    </main>
  );
}
