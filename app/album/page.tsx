"use client";

import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { pageOrigin } from "@/lib/pageOrigin";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

import { PhotoIcon } from "@/components/ui/FamilyIcons";
import PageHeader from "@/components/ui/PageHeader";
import { calendarLabel } from "@/lib/format";
import AppLoading from "@/components/AppLoading";
import { useDialog } from "@/components/Dialog";
import { useLanguage } from "@/components/LanguageProvider";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { useToast } from "@/components/Toast";
import { listAlbumItems, removeAlbumItem } from "@/lib/albumService";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { validateMember } from "@/lib/familyService";
import { useCachedImage } from "@/lib/imageCache";
import { listMembers } from "@/lib/memberService";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import type { AlbumItem } from "@/types/album";
import type { FamilyMember } from "@/types/member";

export default function AlbumPage() {
  return (
    <Suspense fallback={<AppLoading tone="members" message="" />}>
      <AlbumContent />
    </Suspense>
  );
}

function AlbumContent() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  const searchParams = useSearchParams();
  const origin = pageOrigin(searchParams);
  const ownerParam = searchParams.get("member")?.trim() || null;

  const [session, setSession] = useState<LocalSession | null>(null);
  const [owner, setOwner] = useState<FamilyMember | null>(null);
  const [items, setItems] = useState<AlbumItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const removingRef = useRef(false);
  const [removing, setRemoving] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState<Set<string> | null>(null);
  useEffect(() => {
    const container = grid.current;
    if (!container || typeof IntersectionObserver === "undefined") return;
    const ids = new Map(Array.from(container.children, (cell, index) => [cell, items[index].id]));
    const observer = new IntersectionObserver(entries => {
      setNearby(previous => {
        const next = new Set(previous);
        for (const entry of entries) {
          const id = ids.get(entry.target);
          if (!id) continue;
          if (entry.isIntersecting) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    }, { rootMargin: "180px 0px" });
    ids.forEach((_, cell) => observer.observe(cell));
    return () => observer.disconnect();
  }, [items, loading, loadError]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setLightboxIndex(null);
    setItems([]);
    setOwner(null);
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }
    const local = loadSession();
    if (!local) {
      router.replace("/");
      return () => {
        cancelled = true;
      };
    }

    const context = captureMessageCacheContext(local);
    const isCurrent = () => !cancelled && isMessageContextCurrent(context);
    async function run(localSession: LocalSession) {
      try {
        const fresh = await validateMember(
          localSession.member_id,
          localSession.member_token,
        );
        if (!isCurrent()) return;
        if (!fresh) {
          clearSession();
          setSession(null);
          setLoadError(t("chatSessionExpired"));
          setLoading(false);
          return;
        }
        saveSession(fresh);
        setSession(fresh);
        const ownerId = ownerParam ?? fresh.member_id;
        const [members, albumItems] = await Promise.all([
          listMembers(fresh, { includeRemoved: true }),
          listAlbumItems(fresh, ownerId),
        ]);
        if (!isCurrent()) return;
        setOwner(members.find((m) => m.id === ownerId) ?? null);
        setItems(albumItems);
        setLoading(false);
      } catch (err) {
        if (!isCurrent()) return;
        setLoadError(humanizeError(err, language) || t("albumLoadFailed"));
        setLoading(false);
      }
    }

    run(local);
    return () => {
      cancelled = true;
    };
  }, [ownerParam, router, t, language, retry]);

  const isOwn = !!session && !!owner && owner.id === session.member_id;

  const handleRemove = useCallback(
    async (item: AlbumItem) => {
      if (!session || !isOwn || item.owner_member_id !== session.member_id || removingRef.current) return;
      const context = captureMessageCacheContext(session);
      const ok = await dialog.confirm({
        title: t("albumRemove"),
        danger: true,
        message: t("albumRemoveConfirm"),
      });
      if (!ok || removingRef.current || !isMessageContextCurrent(context)) return;
      removingRef.current = true;
      setRemoving(true);
      try {
        await removeAlbumItem(session, item.id);
        if (!isMessageContextCurrent(context)) return;
        toast.success(t("albumRemoved"));
        const next = items.filter((i) => i.id !== item.id);
        setItems((prev) => prev.filter((i) => i.id !== item.id));
        setLightboxIndex((current) => {
          if (current === null || next.length === 0) return null;
          return Math.min(current, next.length - 1);
        });
      } catch (err) {
        if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
      } finally {
        removingRef.current = false;
        if (isMessageContextCurrent(context)) setRemoving(false);
      }
    },
    [session, isOwn, items, dialog, t, toast, language],
  );

  if (loading) {
    return <AppLoading tone="members" message={t("commonLoading")} />;
  }

  const title = isOwn
    ? t("albumMineTitle")
    : t("albumOfTitle", { nickname: owner?.nickname ?? "" });

  return (
    <div className="app-page">
      <PageHeader
        title={title}
        backHref={origin.href}
        backLabel={t(origin.label)}
        avatar={owner && (
          <MemberAvatarCircle
            session={session}
            avatarRef={owner.avatar_url ?? null}
            name={owner.nickname}
            className="h-10 w-10 shrink-0 rounded-full bg-white text-base font-semibold text-slate-700 shadow-[0_8px_18px_rgba(71,64,49,0.08)] ring-1 ring-white/80"
            ariaHidden
          />
        )}
        action={items.length > 0 && (
          <span className="shrink-0 text-sm tabular-nums text-slate-600">
            {t("albumSize", { count: items.length })}
          </span>
        )}
      />

      {loadError ? (
        <div className="section-card text-center">
          <p role="alert" className="text-sm leading-relaxed text-slate-600">{loadError}</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => setRetry((n) => n + 1)}>{t("chatRetry")}</button>
        </div>
      ) : items.length === 0 ? (
        <div className="section-card text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-2xl">
            <PhotoIcon className="h-8 w-8" aria-hidden />
          </div>
          <p className="text-sm leading-relaxed text-slate-500">
            {isOwn ? t("albumEmptyOwn") : t("albumEmptyOther")}
          </p>
        </div>
      ) : (
        <div ref={grid} className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 sm:gap-2">
          {items.map((item, index) => (
            <AlbumThumb
              key={item.id}
              session={session}
              item={item}
              number={index + 1}
              enabled={nearby?.has(item.id) ?? (typeof IntersectionObserver === "undefined")}
              onOpen={() => setLightboxIndex(index)}
            />
          ))}
        </div>
      )}

      {lightboxIndex !== null && items[lightboxIndex] ? (
        <AlbumLightbox
          session={session}
          items={items}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          canRemove={isOwn}
          removing={removing}
          onClose={() => setLightboxIndex(null)}
          onRemove={() => handleRemove(items[lightboxIndex])}
          removeLabel={t("albumRemove")}
          closeLabel={t("albumBack")}
        />
      ) : null}
    </div>
  );
}

function AlbumThumb({
  session,
  item,
  number,
  enabled,
  onOpen,
}: {
  session: LocalSession | null;
  item: AlbumItem;
  number: number;
  enabled: boolean;
  onOpen: () => void;
}) {
  const { t, language } = useLanguage();
  const [broken, setBroken] = useState(false);
  const media = useCachedImage(session, item.image_ref, { enabled });
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("albumPhoto", { number, date: calendarLabel(item.created_at, language, "fullDate") })}
      className="group relative aspect-square overflow-hidden rounded-xl bg-slate-200/70 ring-1 ring-black/5 transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
    >
      {broken || media.status === "error" ? (
        <span className="text-sm font-semibold text-slate-700">{t("chatRetryLoad")}</span>
      ) : media.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={media.url}
          loading="lazy" decoding="async" onError={() => setBroken(true)}
          alt=""
          className="h-full w-full object-cover transition group-hover:brightness-95"
          draggable={false}
        />
      ) : (
        <span
          className="block h-full w-full animate-pulse"
        />
      )}
    </button>
  );
}

function AlbumLightbox({
  session,
  items,
  index,
  onIndexChange,
  canRemove,
  removing,
  onClose,
  onRemove,
  removeLabel,
  closeLabel,
}: {
  session: LocalSession | null;
  items: AlbumItem[];
  index: number;
  onIndexChange: (index: number) => void;
  canRemove: boolean;
  removing: boolean;
  onClose: () => void;
  onRemove: () => void;
  removeLabel: string;
  closeLabel: string;
}) {
  const item = items[index];
  const { language, t } = useLanguage();
  const panel = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const album = panel.current?.parentElement;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
      else if (album?.isConnected) album.querySelector<HTMLElement>("[data-page-back]")?.focus();
    };
  }, []);
  // Removing a photo or reaching the last arrow can detach the focused button.
  // Never take focus away from a pending confirmation dialog.
  useEffect(() => {
    if (document.activeElement === document.body) closeButton.current?.focus({ preventScroll: true });
  }, [item.id, removing]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;
  const goPrev = useCallback(() => {
    if (index > 0) onIndexChange(index - 1);
  }, [index, onIndexChange]);
  const goNext = useCallback(() => {
    if (index < items.length - 1) onIndexChange(index + 1);
  }, [index, items.length, onIndexChange]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !panel.current?.contains(document.activeElement)) return;
      if (e.key === "Tab") {
        const buttons = Array.from(panel.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "ArrowRight") goNext();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, goPrev, goNext]);

  function handleTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1) { touchStartRef.current = null; return; }
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }
  function handleTouchEnd(e: React.TouchEvent) {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.touches.length || !e.changedTouches.length) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // Horizontal swipe only, with a comfortable threshold.
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
    if (e.cancelable) e.preventDefault();
    if (dx > 0) goPrev();
    else goNext();
  }

  const arrowClass =
    "absolute top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white backdrop-blur transition hover:bg-white/20 active:bg-white/25 disabled:opacity-0";

  return (
    <div
      ref={panel}
      aria-label={t("albumPhoto", { number: index + 1, date: calendarLabel(item.created_at, language, "fullDate") })}
      className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-black/95 pb-[env(safe-area-inset-bottom)]"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-[max(env(safe-area-inset-top),0.75rem)]">
        <button
          ref={closeButton}
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="tool-icon-button !bg-white/15 !text-white backdrop-blur hover:!bg-white/20 active:!bg-white/25"
        >
          <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
        </button>
        <span className="text-sm font-medium tabular-nums text-white/90" role="status">
          {index + 1} / {items.length}
        </span>
        {canRemove ? (
          <button
            type="button"
            disabled={removing}
            onClick={onRemove}
            className="min-h-11 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-rose-200 backdrop-blur transition hover:bg-white/20 active:bg-white/25"
          >
            {removing ? t("commonLoading") : removeLabel}
          </button>
        ) : (
          <span className="min-h-10 w-16" aria-hidden />
        )}
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        onTouchCancel={() => { touchStartRef.current = null; }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <AlbumPhoto key={item.id + "-" + attempt} session={session} item={item}
          onClose={onClose} closeLabel={closeLabel} retry={() => {
            closeButton.current?.focus({ preventScroll: true });
            setAttempt((n) => n + 1);
          }} />

        {hasPrev ? (
          <button
            type="button"
            onClick={goPrev}
            className={`${arrowClass} left-3`}
            aria-label={t("albumPrevious")}
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        ) : null}
        {hasNext ? (
          <button
            type="button"
            onClick={goNext}
            className={`${arrowClass} right-3`}
            aria-label={t("albumNext")}
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  );
}

function AlbumPhoto({ session, item, closeLabel, onClose, retry }: {
  session: LocalSession | null;
  item: AlbumItem;
  closeLabel: string;
  onClose: () => void;
  retry: () => void;
}) {
  const { t } = useLanguage();
  const [broken, setBroken] = useState(false);
  const media = useCachedImage(session, item.image_ref);
  if (broken || media.status === "error") {
    return (
      <div className="px-16 text-center">
        <p className="mb-3 text-sm text-white" role="alert">{t("mediaLoadFailed")}</p>
        <button type="button" className="btn-primary" onClick={retry}>{t("chatRetryLoad")}</button>
      </div>
    );
  }
  return (
    <button type="button" onClick={onClose} aria-label={closeLabel}
      className="flex h-full w-full items-center justify-center p-4">
      {media.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media.url} alt="" onError={() => setBroken(true)} draggable={false}
          className="max-h-full max-w-full object-contain" />
      ) : <span className="text-sm text-white/90" role="status">{t("commonLoading")}</span>}
    </button>
  );
}
