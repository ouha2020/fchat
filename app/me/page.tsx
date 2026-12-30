"use client";

import { memberLoadMessage, type MemberLoadError, useRefreshError } from "@/lib/memberLoadError";

import PageHeader from "@/components/ui/PageHeader";
import { pageOrigin } from "@/lib/pageOrigin";
import ProfileSettings from "./ProfileSettings";

import {
  CheckCircleIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

import AppLoading from "@/components/AppLoading";
import { useDialog } from "@/components/Dialog";
import { useLanguage } from "@/components/LanguageProvider";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { useToast } from "@/components/Toast";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { updateMemberAvatar, uploadAvatar } from "@/lib/avatarService";
import { humanizeError } from "@/lib/errors";
import { cacheImageBlob } from "@/lib/imageCache";
import { isMediaCacheGenerationCurrent, mediaCacheGeneration } from "@/lib/mediaCacheStore";
import { prepareAvatarImage } from "@/lib/imageCompression";
import { createLatestRequestGate } from "@/lib/latestRequest";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { validateMemberPage } from "@/lib/documentMemberCheck";
import { notifyMemberProfileChanged } from "@/lib/memberProfileEvents";
import { listMembers } from "@/lib/memberService";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import type { FamilyMember } from "@/types/member";

export default function MePage() {
  return <Suspense fallback={<AppLoading tone="profile" />}><ProfilePage /></Suspense>;
}

function ProfilePage() {
  const origin = pageOrigin(useSearchParams());
  const router = useRouter();
  const toast = useToast();
  const dialog = useDialog();
  const { language, languageReady, t } = useLanguage();
  const [session, setSession] = useState<LocalSession | null>(null);
  const [member, setMember] = useState<FamilyMember | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [loadIssue, setLoadError] = useState<MemberLoadError | null>(null);
  const loadError = memberLoadMessage(loadIssue, language);
  const refreshError = useRefreshError(language);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const avatarUploadRef = useRef<AbortController | null>(null);
  const profileRequestsRef = useRef({
    gate: createLatestRequestGate(),
    pending: null as Promise<void> | null,
  });

  const invalidateProfile = useCallback(() => {
    profileRequestsRef.current.gate.invalidate();
    profileRequestsRef.current.pending = null;
  }, []);

  useEffect(() => {
    setAvatarBusy(false);
    return () => {
      avatarUploadRef.current?.abort();
      avatarUploadRef.current = null;
    };
  }, [session?.family_id, session?.member_id, session?.member_token]);

  const refreshProfile = useCallback(
    (activeSession: LocalSession, quiet = false): Promise<void> => {
      const requests = profileRequestsRef.current;
      if (requests.pending) return requests.pending;
      const isLatest = requests.gate.begin();
      const context = captureMessageCacheContext(activeSession);
      const isCurrent = () => isLatest() && isMessageContextCurrent(context);
      const request = (async () => {
        try {
          const rows = await listMembers(activeSession);
          if (!isCurrent()) return;
          const own = rows.find((row) => row.id === activeSession.member_id &&
            row.family_id === activeSession.family_id && row.status === "active");
          if (!own) {
            setMember(null);
            setLoadError("meLoadFailed");
            return;
          }
          setMember(own);
          setLoadError(null);
        } catch (err) {
          if (!isCurrent()) return;
          if (quiet) toast.error(refreshError(err, "meLoadFailed"));
          else setLoadError({ error: err, fallback: "meLoadFailed" });
        }
      })();
      requests.pending = request;
      void request.then(() => {
        if (requests.pending === request) requests.pending = null;
      });
      return request;
    },
    [refreshError, toast],
  );

  useEffect(() => {
    let cancelled = false;
    invalidateProfile();
    setLoading(true);
    setSession(null);
    setMember(null);
    setLoadError(null);

    if (!isSupabaseConfigured()) {
      setLoading(false);
      setLoadError("envTitle");
      return () => {
        cancelled = true;
        invalidateProfile();
      };
    }

    const local = loadSession();
    if (!local) {
      router.replace("/");
      return () => {
        cancelled = true;
        invalidateProfile();
      };
    }
    const localSession = local;
    const context = captureMessageCacheContext(local);
    const isCurrent = () => !cancelled && isMessageContextCurrent(context);

    async function run() {
      try {
        const fresh = await validateMemberPage("/me", localSession, context);
        if (!isCurrent()) return;
        if (!fresh) {
          clearSession();
          setLoadError("chatSessionExpired");
          setLoading(false);
          return;
        }
        saveSession(fresh);
        setSession(fresh);
        void refreshProfile(fresh);
      } catch (err) {
        if (isCurrent()) {
          setLoadError({ error: err, fallback: "meLoadFailed" });
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }

    queueMicrotask(() => { if (!cancelled) void run(); });
    return () => {
      cancelled = true;
      invalidateProfile();
    };
  }, [invalidateProfile, refreshProfile, router, retry]);

  useEffect(() => {
    if (!session) return;
    const refreshVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshProfile(session, true);
      }
    };
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [refreshProfile, session]);

  async function handleAvatarFile(file: File | null) {
    if (!file || !session || avatarUploadRef.current) return;
    const controller = new AbortController();
    avatarUploadRef.current = controller;
    const generation = mediaCacheGeneration(session);
    const isCurrent = () => !controller.signal.aborted && isMediaCacheGenerationCurrent(session, generation);
    setAvatarBusy(true);
    try {
      // Phone photos routinely exceed the 2MB upload cap — resize/re-encode
      // first (also converts HEIC), same as chat images.
      const prepared = await prepareAvatarImage(file);
      if (!isCurrent()) return;
      const url = await uploadAvatar(session, prepared, controller.signal);
      if (!isCurrent()) return;
      const savedUrl = await updateMemberAvatar(session, url);
      if (!isCurrent()) return;
      invalidateProfile();
      // Keep a local copy of exactly the bytes we uploaded, so the new avatar
      // shows instantly everywhere without a round-trip to storage.
      await cacheImageBlob(session, savedUrl ?? url, prepared).catch(() => undefined);
      if (!isCurrent()) return;
      setMember((current) => current ? { ...current, avatar_url: savedUrl } : current);
      notifyMemberProfileChanged({
        familyId: session.family_id,
        memberId: session.member_id,
        avatarUrl: savedUrl,
      });
      toast.success(t("meAvatarUpdated"));
    } catch (err) {
      if (isCurrent()) toast.error(humanizeError(err, language) || t("meAvatarUploadFailed"));
    } finally {
      if (avatarUploadRef.current === controller) {
        avatarUploadRef.current = null;
        setAvatarBusy(false);
        if (avatarInputRef.current) avatarInputRef.current.value = "";
      }
    }
  }

  async function handleRemoveAvatar() {
    if (!session || !member?.avatar_url || avatarUploadRef.current) return;
    const generation = mediaCacheGeneration(session);
    const ok = await dialog.confirm({
      title: t("meAvatarRemove"),
      message: t("meAvatarRemoveConfirm"),
      danger: true,
    });
    if (!ok || !isMediaCacheGenerationCurrent(session, generation)) return;
    const controller = new AbortController();
    avatarUploadRef.current = controller;
    const isCurrent = () => !controller.signal.aborted && isMediaCacheGenerationCurrent(session, generation);
    setAvatarBusy(true);
    try {
      await updateMemberAvatar(session, null);
      if (!isCurrent()) return;
      invalidateProfile();
      setMember((current) => current ? { ...current, avatar_url: null } : current);
      notifyMemberProfileChanged({
        familyId: session.family_id,
        memberId: session.member_id,
        avatarUrl: null,
      });
      toast.success(t("meAvatarRemoved"));
    } catch (err) {
      if (isCurrent()) toast.error(humanizeError(err, language) || t("meAvatarUploadFailed"));
    } finally {
      if (avatarUploadRef.current === controller) {
        avatarUploadRef.current = null;
        setAvatarBusy(false);
      }
    }
  }

  if (loading || !languageReady) {
    return <AppLoading tone="profile" message={t("commonLoading")} />;
  }

  if (!session) {
    return (
      <div className="app-page">
        <div className="section-card text-center">
          <h1 className="text-lg font-bold text-slate-900">{t("meTitle")}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            {loadError ?? t("meLoadFailed")}
          </p>
          <button type="button" className="btn-primary mt-5 w-full" onClick={() => setRetry((n) => n + 1)}>
            {t("chatRetry")}
          </button>
          <Link href="/" className="btn-ghost mt-2">
            {t("chatBackHome")}
          </Link>
        </div>
      </div>
    );
  }

  const profile = member ?? { nickname: session.nickname, role: session.role, avatar_url: null };

  return (
    <div className="app-page">
      <PageHeader
        title={t("meTitle")}
        backLabel={t(origin.source === "members" ? origin.label : "commonBackToChat")}
        backHref={origin.source === "members" ? origin.href : "/chat"}
      />

      <section className="mb-4 rounded-[22px] bg-brand-50 p-4 ring-1 ring-brand-100">
        <div className="flex min-w-0 items-center gap-4">
          <div className="shrink-0">
            <button
              type="button"
              className="native-press flex w-20 flex-col items-center gap-1.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
              disabled={avatarBusy || !member}
              onClick={() => avatarInputRef.current?.click()}
              aria-label={profile.avatar_url ? t("meAvatarChange") : t("meAvatarUpload")}
              title={profile.avatar_url ? t("meAvatarChange") : t("meAvatarUpload")}
            >
              <MemberAvatarCircle
                session={session}
                avatarRef={profile.avatar_url}
                name={profile.nickname}
                className="h-16 w-16 rounded-full bg-white text-2xl font-bold text-brand-700 ring-1 ring-brand-200"
              />
              <span className="text-xs font-semibold leading-5 text-brand-700">
                {profile.avatar_url ? t("meAvatarChange") : t("meAvatarUpload")}
              </span>
            </button>
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-brand-800 [overflow-wrap:anywhere]">
              <span className="sr-only">{t("meIdentity")} </span>
              {session.family_name}
            </p>
            <h2 className="mt-1 break-words text-2xl font-bold leading-tight text-slate-950">
              {profile.nickname}
            </h2>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
              {profile.nickname.trim().toLocaleLowerCase() !==
              roleLabel(profile.role, t).trim().toLocaleLowerCase() ? (
                <span className="tone-chip tone-chip-success">
                  {roleLabel(profile.role, t)}
                </span>
              ) : null}
              <span className="tone-chip tone-chip-muted">
                {session.is_admin ? t("commonAdmin") : t("meMember")}
              </span>
            </div>
          </div>
        </div>

        {avatarBusy && <p role="status" className="mt-2 text-sm text-brand-800">{t("meUploading")}</p>}
        <input
          ref={avatarInputRef}
          className="hidden"
          type="file"
          accept="image/*"
          onChange={(event) => {
            void handleAvatarFile(event.target.files?.[0] ?? null);
          }}
        />

        <div
          className={profile.avatar_url ? "mt-3 grid grid-cols-1 gap-2" : "hidden"}
        >
          {profile.avatar_url ? (
            <button
              type="button"
              className="btn-ghost min-w-0 gap-2 px-3 text-sm !text-rose-700 hover:!bg-rose-50"
              disabled={avatarBusy}
              onClick={() => {
                void handleRemoveAvatar();
              }}
            >
              <TrashIcon className="h-4 w-4" aria-hidden="true" />
              {t("meAvatarRemove")}
            </button>
          ) : null}
        </div>

        <div className="mt-3 flex min-w-0 items-start gap-2 border-t border-brand-200 pt-2 text-xs leading-5 text-slate-600">
          <CheckCircleIcon
            className="mt-0.5 h-4 w-4 shrink-0 text-brand-700"
            aria-hidden="true"
          />
          <p className="min-w-0 break-words">{t(session.is_admin ? "meIdentitySaved" : "settingsIdentityNote")}</p>
        </div>
      </section>

      {loadError ? (
        <div role="alert" className="section-card text-center">
          <p className="text-sm leading-6 text-slate-600">{loadError}</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => {
            setLoadError(null);
            void refreshProfile(session);
          }}>{t("chatRetry")}</button>
        </div>
      ) : null}

      <ProfileSettings session={session} onSessionChange={setSession} profileReady={!!member || !!loadError} />
    </div>
  );
}

function roleLabel(role: string, t: ReturnType<typeof useLanguage>["t"]): string {
  if (role === "mother") return t("roleMother");
  if (role === "child") return t("roleChild");
  return t("roleFather");
}
