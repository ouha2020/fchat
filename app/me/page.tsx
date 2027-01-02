"use client";
import FamilyHeader from "@/components/ui/FamilyHeader";
import FamilyDock from "@/components/ui/FamilyDock";

import { memberLoadMessage, type MemberLoadError, useRefreshError } from "@/lib/memberLoadError";

import PageHeader from "@/components/ui/PageHeader";
import { pageOrigin } from "@/lib/pageOrigin";
import ProfileSettings from "./ProfileSettings";

import { CameraIcon, TrashIcon } from "@heroicons/react/24/outline";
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
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const member = members.find(row => row.id === session?.member_id &&
    row.family_id === session.family_id && row.status === "active");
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
    pending: null as Promise<boolean | undefined> | null,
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
    (activeSession: LocalSession, quiet = false): Promise<boolean | undefined> => {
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
            setMembers([]);
            setLoadError("meLoadFailed");
            return false;
          }
          setMembers(rows);
          setLoadError(null);
          return true;
        } catch (err) {
          if (!isCurrent()) return;
          if (quiet) toast.error(refreshError(err, "meLoadFailed"));
          else setLoadError({ error: err, fallback: "meLoadFailed" });
          return false;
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
    setMembers([]);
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
      setMembers(rows => rows.map(row => row.id === session.member_id ? { ...row, avatar_url: savedUrl } : row));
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
      setMembers(rows => rows.map(row => row.id === session.member_id ? { ...row, avatar_url: null } : row));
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
  const avatarAction = t(profile.avatar_url ? "meAvatarChange" : "meAvatarUpload");
  const role = roleLabel(profile.role, t);
  const showRole = profile.nickname.trim().toLocaleLowerCase() !== role.trim().toLocaleLowerCase();

  return (
    <div className="app-page">
      {origin.source !== "members" && <FamilyHeader source="me" session={session}
        members={members}
        onRefresh={() => refreshProfile(session)} />}
      <PageHeader
        title={t("meTitle")}
        backLabel={origin.source === "members" ? t(origin.label) : undefined}
        backHref={origin.source === "members" ? origin.href : "/chat"}
      />

      <section aria-label={t("meIdentity")} className="rounded-[18px] bg-brand-50 p-4 ring-1 ring-brand-100">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            className="native-press relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
            disabled={avatarBusy || !member}
            onClick={() => avatarInputRef.current?.click()}
            aria-label={avatarAction}
            title={avatarAction}
          >
            <MemberAvatarCircle
              session={session}
              avatarRef={profile.avatar_url}
              name={profile.nickname}
              ariaHidden
              className="h-16 w-16 bg-white text-2xl font-bold text-brand-700 ring-1 ring-brand-100"
            />
            <span className="absolute bottom-0 right-0 grid h-6 w-6 place-items-center rounded-full bg-brand-700 text-white ring-2 ring-brand-50">
              <CameraIcon className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>

          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="min-w-0 text-xl font-bold leading-tight text-ink">{profile.nickname}</h2>
              <span className="max-w-full rounded-full bg-white px-2 py-1 text-xs font-semibold text-brand-800">
                {session.is_admin ? t("commonAdmin") : t("meMember")}
              </span>
            </div>
            <p className="mt-1 text-sm leading-5 text-slate-600">
              {session.family_name}
              {showRole && <> · {role}</>}
            </p>
          </div>

          {profile.avatar_url && (
            <button
              type="button"
              className="tool-icon-button !bg-transparent !text-rose-700 hover:!bg-rose-50"
              disabled={avatarBusy}
              aria-label={t("meAvatarRemove")}
              title={t("meAvatarRemove")}
              onClick={() => void handleRemoveAvatar()}
            >
              <TrashIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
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
      </section>

      {loadError ? (
        <div role="alert" className="section-card mt-4 text-center">
          <p className="text-sm leading-6 text-slate-600">{loadError}</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => {
            setLoadError(null);
            void refreshProfile(session);
          }}>{t("chatRetry")}</button>
        </div>
      ) : null}

      <ProfileSettings session={session} onSessionChange={setSession} profileReady={!!member || !!loadError} />
      <FamilyDock current="/me" session={session} />
    </div>
  );
}

function roleLabel(role: string, t: ReturnType<typeof useLanguage>["t"]): string {
  if (role === "mother") return t("roleMother");
  if (role === "child") return t("roleChild");
  return t("roleFather");
}
