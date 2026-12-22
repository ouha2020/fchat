"use client";

import { ArrowLeftIcon, ArrowTopRightOnSquareIcon, PhotoIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { useLanguage } from "@/components/LanguageProvider";
import { useDialog } from "@/components/Dialog";
import { loadSession, type LocalSession } from "@/lib/authLocal";
import { setChatBackground } from "@/lib/chatBackground";
import { calendarLabel } from "@/lib/format";
import { getMessageById } from "@/lib/messageService";
import { safeRestoreSession } from "@/lib/memberRestore";
import { isMessageVisibleToSession } from "@/lib/messageList";
import { trackLoadedImage, useCachedImage } from "@/lib/imageCache";
import { safeHttpUrl } from "@/lib/security";
import { captureMessageCacheContext, isMessageContextCurrent, messageIdentityMatches } from "@/lib/messageCacheLifecycle";

export default function ImagePreviewPage() {
  return (
    <Suspense
      fallback={
        <main className="fixed inset-0 z-50 bg-[#0b0c0b]" aria-label="Loading image preview" />
      }
    >
      <ImagePreviewContent />
    </Suspense>
  );
}

function ImagePreviewContent() {
  const [attempt, setAttempt] = useState(0);
  const params = useSearchParams();
  return <ImageViewer key={JSON.stringify([params.get("mid"), params.get("src"), attempt])} onRetry={() => setAttempt((n) => n + 1)} />;
}

function ImageViewer({ onRetry }: { onRetry: () => void }) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const searchParams = useSearchParams();
  const messageId = searchParams.get("mid")?.trim() ?? null;
  const legacySrc = safeHttpUrl(searchParams.get("src")?.trim() ?? "");
  const lastTouchAtRef = useRef(0);
  const confirming = useRef(false);
  const [session, setSession] = useState<LocalSession | null>(null);
  const [mediaRef, setMediaRef] = useState<string | null>(null);
  const [messageDate, setMessageDate] = useState<string | null>(null);
  const [privatePhoto, setPrivatePhoto] = useState(false);
  // Distinguishes "still figuring out which image to show" from "there is
  // conclusively nothing to show" so the error screen doesn't flash while
  // the message lookup and URL signing are in flight.
  const [refMissing, setRefMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const media = useCachedImage(session, mediaRef, {
    messageId,
    preview: true,
  });
  const [decodeFailed, setDecodeFailed] = useState(false);
  const src = decodeFailed ? null : media.url;

  useEffect(() => {
    setRefMissing(false);
    const currentSession = loadSession();
    if (!currentSession || (!messageId && !legacySrc)) {
      setRefMissing(true);
      return;
    }
    let cancelled = false;
    const context = captureMessageCacheContext(currentSession);
    // Neither a direct preview nor a legacy link may expose cached bytes
    // while the current member is still unverified. No chat handoff here.
    void safeRestoreSession(currentSession.member_id, currentSession.member_token)
      .then(async result => {
        if (cancelled || !isMessageContextCurrent(context)) return;
        if (result.status !== "valid" || !messageIdentityMatches(result.session, context.identity)) {
          setRefMissing(true);
          return;
        }
        const verified = result.session;
        if (!messageId) {
          setSession(verified);
          setMediaRef(legacySrc);
          return;
        }
        const message = await getMessageById(verified, messageId);
        if (cancelled || !isMessageContextCurrent(context)) return;
        const ref =
          message?.id === messageId && message.message_type === "image" && !message.deleted_at &&
            isMessageVisibleToSession(message, verified)
            ? message.image_url
            : null;
        setSession(verified);
        setPrivatePhoto(!!ref && !!message?.recipient_member_id);
        setMessageDate(ref ? message?.created_at ?? null : null);
        setMediaRef(ref);
        if (!ref) setRefMissing(true);
      })
      .catch(() => {
        if (cancelled || !isMessageContextCurrent(context)) return;
        setMediaRef(null);
        setMessageDate(null);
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
    <main className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col justify-between bg-[#0b0c0b] text-white">
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top),0.875rem)]">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/15 text-white transition hover:bg-white/25 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          aria-label={t("previewBack")}
        >
          <ArrowLeftIcon className="h-5 w-5" aria-hidden="true" />
        </button>
        <span className="truncate text-sm font-medium tabular-nums text-white/90">
          {messageDate ? calendarLabel(messageDate, language, "dayShort") : ""}
        </span>
        <div className="h-11 w-11 shrink-0" aria-hidden="true" />
      </div>

      {notice ? (
        <div className="pointer-events-none absolute inset-x-0 top-[max(calc(env(safe-area-inset-top)+4rem),4.5rem)] z-10 flex justify-center px-4">
          <div role="status" className="max-w-full break-words rounded-xl border border-white/10 bg-zinc-900/95 px-4 py-2 text-sm font-medium text-white">
            {notice}
          </div>
        </div>
      ) : null}

      {src ? (
        <>
          <div className="flex min-h-0 flex-1 items-center justify-center px-3 py-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              decoding="async" onLoad={trackLoadedImage}
              sizes="100vw"
              onError={() => setDecodeFailed(true)}
              alt={t("previewAlt")}
              className="max-h-full max-w-full object-contain"
              draggable={false}
              onDoubleClick={handleSetBackground}
              onTouchEnd={handlePreviewTouchEnd}
            />
          </div>
          <div className="shrink-0 px-4 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-2">
            <div className="mx-auto flex w-full max-w-md items-center gap-2 rounded-2xl border border-white/15 bg-zinc-900/95 p-1.5">
              <button
                type="button"
                onClick={handleSetBackground}
                className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-500 px-3 py-2 text-sm font-semibold text-brand-950 transition hover:bg-brand-400 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
                aria-label={t("previewSetBackground")}
              >
                <PhotoIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t("previewSetBackground")}</span>
              </button>
              <a
                href={src}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-sm font-medium text-white transition hover:bg-white/20 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                aria-label={t("previewOpenOriginal")}
              >
                <ArrowTopRightOnSquareIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t("previewOpenOriginal")}</span>
              </a>
            </div>
          </div>
        </>
      ) : decodeFailed || refMissing || (mediaRef !== null && media.status === "error") ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 pb-16 text-center">
          <div>
            <h1 className="text-lg font-semibold">{t("previewErrorTitle")}</h1>
            <p className="mt-2 text-sm text-white/70">{t("previewErrorBody")}</p>
          </div>
          <button type="button" className="btn-primary" onClick={onRetry}>{t("chatRetry")}</button>
          <Link
            href="/chat"
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-5 py-2.5 text-sm font-medium text-slate-900 transition hover:bg-white/90"
          >
            {t("previewBackChat")}
          </Link>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center px-6 pb-16">
          <p className="text-sm text-white/70">{t("commonLoading")}</p>
        </div>
      )}
    </main>
  );
}
