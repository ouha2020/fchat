"use client";

import Link from "next/link";
import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { trackLoadedImage, useCachedImage } from "@/lib/imageCache";
import type { BubbleProps } from "./ChatMessage";

// One progress indicator for both directions: a determinate ring with a
// percentage when the fraction is known (upload, or download with a known
// length), and a spinning indeterminate ring when it isn't. `overlay` renders
// white on a dark scrim over an image; `inline` renders on a light placeholder.
function MediaProgressRing({
  fraction,
  label,
  variant = "overlay",
}: {
  fraction: number | null;
  label: string;
  variant?: "overlay" | "inline";
}) {
  const radius = 20;
  const circumference = 2 * Math.PI * radius;
  const indeterminate = fraction === null;
  const value = indeterminate ? 0.25 : Math.max(0, Math.min(1, fraction));
  const dashoffset = circumference * (1 - value);
  const overlay = variant === "overlay";
  const trackStroke = overlay ? "rgba(255,255,255,0.3)" : "rgba(100,116,139,0.25)";
  const progressStroke = overlay ? "#ffffff" : "#52752d";
  const percent = Math.round(value * 100);
  return (
    <div
      className={`relative flex h-16 w-16 items-center justify-center rounded-full ${
        overlay ? "bg-black/65 text-white" : "text-slate-600"
      }`}
      role="status"
      aria-label={indeterminate ? label : `${label} ${percent}%`}
    >
      <svg
        width="52"
        height="52"
        viewBox="0 0 52 52"
        className={`-rotate-90 ${indeterminate ? "motion-safe:animate-spin" : ""}`}
      >
        <circle
          cx="26"
          cy="26"
          r={radius}
          fill="none"
          stroke={trackStroke}
          strokeWidth="4"
        />
        <circle
          cx="26"
          cy="26"
          r={radius}
          fill="none"
          stroke={progressStroke}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashoffset}
          className={indeterminate ? undefined : "motion-safe:transition-[stroke-dashoffset] motion-safe:duration-200 motion-safe:ease-linear"}
        />
      </svg>
      {indeterminate ? null : (
        <span className="absolute text-[11px] font-semibold">{percent}%</span>
      )}
    </div>
  );
}

export default function ImageBubble(props: BubbleProps) {
  const [attempt, setAttempt] = useState(0);
  return <ImageContent key={attempt} {...props} onReloadMedia={() => setAttempt(n => n + 1)} />;
}

function ImageContent({
  message, session, mediaActive, isPrivate, highlighted, actionClass, actionHandlers, onReloadMedia, onRetryUpload,
}: BubbleProps & { onReloadMedia: () => void }) {
  const { t } = useLanguage();
  const highlightClass = highlighted ? "important-message-highlight" : "";
  const imageMedia = useCachedImage(session, message.image_url, { messageId: message.id, enabled: mediaActive });
  const imageUrl = imageMedia.url;
  const [brokenImage, setBrokenImage] = useState<string | null>(null);

  if (message.upload_status) {
    const previewSrc = message.local_preview_url ?? null;
    const failed = message.upload_status === "failed";
    return (
      <div
        {...(failed ? actionHandlers : {})}
        className={`relative min-h-28 max-w-full overflow-hidden rounded-[20px] bg-stone-100 shadow-sm ${isPrivate ? "ring-2 ring-violet-200" : ""} ${highlightClass}`}
      >
        {isPrivate && (
          <span className="absolute left-2 top-2 z-10 rounded-full bg-white px-2 py-1 text-xs font-semibold text-violet-800">
            {t("messageWhisperLabel")}
          </span>
        )}
        {previewSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewSrc}
            decoding="async" sizes="(min-width: 640px) 28rem, 76vw"
            alt={t("messageImageAlt")}
            className={`max-h-72 max-w-full rounded-[20px] object-cover transition ${
              failed ? "opacity-40" : "opacity-60"
            }`}
            draggable={false}
          />
        ) : (
          <div className="h-40 w-48 max-w-full rounded-[20px] bg-slate-200/80" />
        )}
        <div className="absolute inset-0 flex items-center justify-center">
          {failed ? (
            <button
              type="button"
              onClick={() => onRetryUpload?.(message)}
              className="flex min-h-11 max-w-[85%] flex-col items-center gap-1 rounded-2xl bg-black/70 px-4 py-2 text-center text-xs font-medium text-white"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M23 4v6h-6" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              {t("chatImageUploadFailed")}
            </button>
          ) : (
            <MediaProgressRing
              fraction={message.upload_progress ?? 0}
              label={t("chatImageUploading")}
              variant="overlay"
            />
          )}
        </div>
      </div>
    );
  }

  if (!mediaActive && !imageUrl) {
    return <div className="h-40 w-48 max-w-full rounded-[20px] bg-slate-200/80" aria-hidden="true" />;
  }
  if (!imageUrl || brokenImage === imageUrl) {
    const failed = imageMedia.status === "error" || !!imageUrl;
    return (
      <div
        {...actionHandlers}
        role="status"
        className={`relative max-w-full overflow-hidden rounded-[20px] ring-1 ring-stone-200 ${isPrivate ? "ring-2 ring-violet-200" : ""} ${actionClass} ${highlightClass}`}
      >
        <div className="flex h-40 w-48 max-w-full items-center justify-center rounded-[20px] bg-slate-200/80">
          {failed ? (
            <button type="button" className="btn-secondary" onClick={onReloadMedia}>
              {t("chatRetryLoad")}
            </button>
          ) : (
            <MediaProgressRing
              fraction={imageMedia.progress}
              label={t("commonLoading")}
              variant="inline"
            />
          )}
        </div>
        <span className="sr-only">
          {failed ? t("mediaLoadFailed") : t("commonLoading")}
        </span>
      </div>
    );
  }
  const previewHref = `/image-preview?mid=${encodeURIComponent(message.id)}`;

  return (
    <div
      {...actionHandlers}
      className={`relative max-w-full overflow-hidden rounded-[20px] ring-1 ring-stone-200 ${isPrivate ? "ring-2 ring-violet-200" : ""} ${actionClass} ${highlightClass}`}
    >
      {isPrivate ? (
        <span className="absolute left-2 top-2 z-10 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-violet-700 shadow-sm">
          {t("messageWhisperLabel")}
        </span>
      ) : null}
      <Link
        href={previewHref}
        prefetch={false}
        className="block"
        onClickCapture={(e) => {
          // Don't navigate when the user is in the middle of a long-press.
          actionHandlers.onClickCapture(e);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          onLoad={trackLoadedImage}
          decoding="async" sizes="(min-width: 640px) 28rem, 76vw"
          onError={() => setBrokenImage(imageUrl)}
          alt={t("messageImageAlt")}
          className="max-h-72 max-w-full rounded-[20px] object-cover"
          draggable={false}
        />
      </Link>
    </div>
  );
}
