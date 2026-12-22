"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useLanguage } from "@/components/LanguageProvider";
import { formatDuration } from "@/lib/formatDuration";

interface Props {
  messageId: string;
  url: string | null;
  durationMs: number | null;
  isMine: boolean;
  nearViewport?: boolean;
  highlighted?: boolean;
  /** The signed URL failed permanently — render "unavailable" instead of loading. */
  loadFailed?: boolean;
  onPlaybackError?: () => void;
}

const BAR_COUNT = 14;
const PLAYED_AUDIO_PREFIX = "family-chat:played-audio:";

let activeVoice: HTMLAudioElement | null = null;

function releaseAudio(audio: HTMLAudioElement | null) {
  if (!audio) return;
  if (activeVoice === audio) activeVoice = null;
  audio.onended = null;
  audio.onpause = null;
  audio.onerror = null;
  audio.ontimeupdate = null;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

export default function AudioBubble({
  messageId,
  url,
  durationMs,
  isMine,
  nearViewport = true,
  highlighted,
  loadFailed = false,
  onPlaybackError,
}: Props) {
  const { t } = useLanguage();
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(isMine);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!nearViewport) return;
    if (isMine) {
      setPlayed(true);
      return;
    }
    try {
      setPlayed(window.localStorage.getItem(`${PLAYED_AUDIO_PREFIX}${messageId}`) === "1");
    } catch {
      setPlayed(false);
    }
  }, [isMine, messageId, nearViewport]);

  useEffect(() => {
    setPlaying(false);
    setElapsed(0);
    return () => {
      releaseAudio(audioRef.current);
      audioRef.current = null;
    };
  }, [messageId, url]);

  useEffect(() => {
    if (!playing) return;
    const pause = () => audioRef.current?.pause();
    const onVisibility = () => { if (document.hidden) pause(); };
    window.addEventListener("pagehide", pause);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", pause);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [playing]);

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (loadFailed) {
      onPlaybackError?.();
      return;
    }
    if (!url) return;
    const audio = audioRef.current ?? new Audio(url);
    if (!audio.paused || playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    if (activeVoice !== audio) activeVoice?.pause();
    activeVoice = audio;
    audioRef.current = audio;
    const reportPlaybackError = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      releaseAudio(audio);
      setPlaying(false);
      setElapsed(0);
      onPlaybackError?.();
    };
    audio.onended = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      releaseAudio(audio);
      setPlaying(false);
      setElapsed(0);
    };
    audio.onpause = () => setPlaying(false);
    audio.ontimeupdate = () => {
      if (!audio.ended) setElapsed(Math.round(audio.currentTime * 1000));
    };
    audio.onerror = reportPlaybackError;
    void audio.play().then(() => {
      if (audioRef.current !== audio || activeVoice !== audio || audio.paused) return;
      if (document.hidden) { audio.pause(); return; }
      setPlaying(true);
      setPlayed(true);
      try {
        window.localStorage.setItem(`${PLAYED_AUDIO_PREFIX}${messageId}`, "1");
      } catch {
        // Private browsing may deny storage even when playback succeeded.
      }
    }).catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      reportPlaybackError();
    });
  }

  // Width grows with duration up to ~60s. Capped to keep bubbles readable.
  const seconds = Math.max(1, Math.round((durationMs ?? 1000) / 1000));
  const capped = Math.min(seconds, 60);
  const width = Math.min(260, 164 + capped * 1.8);

  const baseColors = isMine
    ? "bg-brand-500 text-brand-950"
    : "bg-white text-slate-800 ring-1 ring-slate-100";
  const subColors = isMine ? "text-brand-950" : "text-slate-500";
  const buttonRing = isMine
    ? "bg-white/20 hover:bg-white/30"
    : "bg-brand-500/10 text-brand-600 hover:bg-brand-500/20";
  const barColor = isMine ? "bg-brand-700" : "bg-slate-400";

  // Pseudo-random but stable bar heights. Seeded by the message id — signed
  // media URLs rotate every few minutes, so seeding by URL would reshuffle
  // the bars while the bubble is on screen.
  // Keep the actual control, label and audio session mounted when scrolled
  // out of view. No offscreen waveform nodes or continuously running CSS.
  const heights = useMemo(() => nearViewport ? makeWaveform(messageId, BAR_COUNT) : [],
    [messageId, nearViewport]);
  const durationLabel = formatDuration(durationMs ?? 0);
  const progress = Math.min(1, elapsed / Math.max(1, durationMs ?? 0));
  const actionLabel = loadFailed
    ? onPlaybackError ? t("chatRetryLoad") : t("mediaLoadFailed")
    : url
      ? playing
        ? t("audioPause")
        : t("audioPlay")
      : t("commonLoading");
  const audioLabel = [
    actionLabel,
    t("chatAudioMessage"),
    durationLabel,
    elapsed > 0 ? t("chatVoiceProgress", { time: formatDuration(elapsed) }) : null,
    !isMine && !played ? t("audioUnplayed") : null,
  ]
    .filter(Boolean)
    .join(" / ");

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!url && !(loadFailed && onPlaybackError)}
      aria-label={audioLabel}
      aria-pressed={playing}
      title={audioLabel}
      style={{ width: `${width}px`, maxWidth: "100%" }}
      className={`relative flex min-w-0 items-center gap-2 rounded-full px-3 py-2 text-sm shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-offset-2 active:scale-[0.98] ${
        loadFailed
          ? "disabled:cursor-not-allowed disabled:opacity-60"
          : "disabled:cursor-wait disabled:opacity-75"
      } ${baseColors} ${
        isMine ? "flex-row-reverse" : "flex-row"
      } ${highlighted ? "important-message-highlight" : ""}`}
    >
      {!isMine && !played ? (
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white">
          <span className="sr-only">{t("audioUnplayed")}</span>
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${buttonRing}`}
      >
        {playing ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path d="M8 5v14l11-7L8 5z" />
          </svg>
        )}
      </span>
      <span
        aria-hidden="true"
        className="flex min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden"
      >
        {heights.map((h, i) => (
          <span
            key={i}
            className={`inline-block w-[2px] rounded-full motion-reduce:!animate-none ${barColor}`}
            style={{
              height: `${h}px`,
              opacity: i / BAR_COUNT < progress ? 1 : elapsed ? 0.35 : 0.65,
              animation: playing
                ? `audio-wave ${0.6 + (i % 4) * 0.15}s ease-in-out ${
                    (i % 5) * 0.07
                  }s infinite alternate`
                : undefined,
              transformOrigin: "center",
            }}
          />
        ))}
      </span>
      <span className={`min-w-[2.25rem] max-w-[65%] shrink-0 break-words text-right text-xs tabular-nums ${subColors}`}>
        {loadFailed ? actionLabel : elapsed > 0 && durationMs
          ? formatDuration(Math.max(0, durationMs - elapsed))
          : durationLabel}
      </span>
    </button>
  );
}

function makeWaveform(seed: string, count: number): number[] {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    const v = (h % 1000) / 1000;
    out.push(6 + Math.round(v * 14));
  }
  return out;
}
