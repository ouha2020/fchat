"use client";

import { memberLoadMessage, type MemberLoadError, useRefreshError } from "@/lib/memberLoadError";

import { PhotoIcon, UsersIcon, CalendarDaysIcon, preloadFamilyIcons } from "@/components/ui/FamilyIcons";
import { useListReturn } from "@/components/ui/useListReturn";
import PageHeader from "@/components/ui/PageHeader";

import {
  CheckCircleIcon,
  ChevronRightIcon,
  Cog6ToothIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { calendarLabel } from "@/lib/format";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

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
import { getPersonalDashboard } from "@/lib/personalDashboardService";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import type {
  PersonalDashboard,
  PersonalDashboardScheduleItem,
} from "@/types/personalDashboard";

export default function MePage() {
  preloadFamilyIcons("photo", "calendar", "members");
  const router = useRouter();
  const toast = useToast();
  const dialog = useDialog();
  const { language, t } = useLanguage();
  const [session, setSession] = useState<LocalSession | null>(null);
  const [dashboard, setDashboard] = useState<PersonalDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [loadIssue, setLoadError] = useState<MemberLoadError | null>(null);
  const loadError = memberLoadMessage(loadIssue, language);
  const refreshError = useRefreshError(language);
  const { remember, rememberLink } = useListReturn("me", session, !!dashboard && !loading && !loadError);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const avatarUploadRef = useRef<AbortController | null>(null);
  const dashboardRequestsRef = useRef({
    gate: createLatestRequestGate(),
    pending: null as Promise<void> | null,
  });

  const invalidateDashboard = useCallback(() => {
    dashboardRequestsRef.current.gate.invalidate();
    dashboardRequestsRef.current.pending = null;
  }, []);

  useEffect(() => {
    setAvatarBusy(false);
    return () => {
      avatarUploadRef.current?.abort();
      avatarUploadRef.current = null;
    };
  }, [session?.family_id, session?.member_id, session?.member_token]);

  const refreshDashboard = useCallback(
    (activeSession: LocalSession, quiet = false): Promise<void> => {
      const requests = dashboardRequestsRef.current;
      if (requests.pending) return requests.pending;
      const isCurrent = requests.gate.begin();
      const request = (async () => {
        try {
          const todayStart = startOfDay(new Date());
          const todayEnd = addDays(todayStart, 1);
          const rows = await getPersonalDashboard(
            activeSession,
            todayStart,
            todayEnd,
            new Date(),
          );
          if (isCurrent()) setDashboard(rows);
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
    invalidateDashboard();
    setLoading(true);
    setLoadError(null);

    if (!isSupabaseConfigured()) {
      setLoading(false);
      setLoadError("envTitle");
      return () => {
        cancelled = true;
        invalidateDashboard();
      };
    }

    const local = loadSession();
    if (!local) {
      router.replace("/");
      return () => {
        cancelled = true;
        invalidateDashboard();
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
        await refreshDashboard(fresh, false);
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
      invalidateDashboard();
    };
  }, [invalidateDashboard, refreshDashboard, router, retry]);

  useEffect(() => {
    if (!session) return;
    const refreshVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshDashboard(session, true);
      }
    };
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [refreshDashboard, session]);

  function openSchedule(item: PersonalDashboardScheduleItem) {
    remember();
    const start = new Date(item.starts_at);
    const date = [start.getFullYear(), String(start.getMonth() + 1).padStart(2, "0"),
      String(start.getDate()).padStart(2, "0")].join("-");
    router.push(`/schedule?view=day&date=${date}&item=${encodeURIComponent(item.id)}&from=me`);
  }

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
      invalidateDashboard();
      // Keep a local copy of exactly the bytes we uploaded, so the new avatar
      // shows instantly everywhere without a round-trip to storage.
      await cacheImageBlob(session, savedUrl ?? url, prepared).catch(() => undefined);
      if (!isCurrent()) return;
      setDashboard((current) =>
        current
          ? {
              ...current,
              profile: {
                ...current.profile,
                avatar_url: savedUrl,
              },
            }
          : current,
      );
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
    if (!session || !dashboard?.profile.avatar_url || avatarUploadRef.current) return;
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
      invalidateDashboard();
      setDashboard((current) =>
        current
          ? {
              ...current,
              profile: {
                ...current.profile,
                avatar_url: null,
              },
            }
          : current,
      );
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

  if (loading) {
    return <AppLoading tone="profile" message={t("commonLoading")} />;
  }

  if (loadError || !session || !dashboard) {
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

  const profile = dashboard.profile;

  return (
    <div className="app-page" onClickCapture={rememberLink}>
      <PageHeader
        title={t("meTitle")}
        backLabel={t("commonBackToChat")}
        action={
          <Link
            href="/settings?from=me"
            className="tool-icon-button native-press shrink-0"
            aria-label={t("chatSettings")}
            title={t("chatSettings")}
          >
            <Cog6ToothIcon className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
      />

      <section className="mb-4 rounded-[22px] bg-brand-50 p-4 ring-1 ring-brand-100">
        <div className="flex min-w-0 items-center gap-4">
          <div className="shrink-0">
            <button
              type="button"
              className="native-press flex w-20 flex-col items-center gap-1.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
              disabled={avatarBusy}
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
              {profile.family_name}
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
                {profile.is_admin ? t("commonAdmin") : t("meMember")}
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
          <p className="min-w-0 break-words">{t("meIdentitySaved")}</p>
        </div>
      </section>

      <nav className="quick-links mb-4" aria-label={t("meTitle")}>
        <Link href="/album?from=me"><PhotoIcon className="h-7 w-7" />{t("albumMineTitle")}</Link>
        <Link href={`/schedule?view=week&assignee=${encodeURIComponent(session.member_id)}&from=me`}>
          <CalendarDaysIcon className="h-7 w-7" />{t("meMyCalendar")}
        </Link>
        <Link href="/members?from=me"><UsersIcon className="h-7 w-7" />{t("chatMembers")}</Link>
      </nav>
      <div className="surface-group divide-y divide-stone-100 px-4">
        <DashboardSection
          title={t("meTodayAssigned")}
          empty={t("meTodayAssignedEmpty")}
          items={dashboard.today_assigned}
          language={language}
          t={t}
          onOpen={openSchedule}
          tone="brand"
        />
        <DashboardSection
          title={t("meUpcoming")}
          empty={t("meUpcomingEmpty")}
          items={dashboard.upcoming}
          language={language}
          t={t}
          onOpen={openSchedule}
          tone="amber"
          footer={
            <Link
              href="/schedule?from=me"
              className="native-press inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-1 text-sm font-semibold text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            >
              {t("meViewSchedule")}
              <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
            </Link>
          }
        />
        <DashboardSection
          title={t("meCreatedByMe")}
          empty={t("meCreatedByMeEmpty")}
          items={dashboard.created_by_me}
          language={language}
          t={t}
          onOpen={openSchedule}
          tone="sky"
        />
        <DashboardSection
          title={t("meRecentDone")}
          empty={t("meRecentDoneEmpty")}
          items={dashboard.recent_done}
          language={language}
          t={t}
          onOpen={openSchedule}
          tone="slate"
          done
        />
      </div>
    </div>
  );
}

function DashboardSection({
  title,
  empty,
  items,
  language,
  t,
  onOpen,
  footer,
  tone,
  done = false,
}: {
  title: string;
  empty: string;
  items: PersonalDashboardScheduleItem[];
  language: string;
  t: ReturnType<typeof useLanguage>["t"];
  onOpen: (item: PersonalDashboardScheduleItem) => void;
  footer?: ReactNode;
  tone: DashboardTone;
  done?: boolean;
}) {
  const sectionTone = dashboardTone(tone);
  const [expanded, setExpanded] = useState(false);
  const limit = 3;

  return (
    <section className="min-w-0 py-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${sectionTone.dot}`}
            aria-hidden="true"
          />
          <h2 className="min-w-0 break-words text-base font-bold text-slate-900">
            {title}
          </h2>
          <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-stone-100 px-1.5 text-xs font-semibold text-slate-600">
            {items.length}
          </span>
        </div>
        {footer}
      </div>
      {items.length === 0 ? (
        <p className="mt-1 break-words pl-[18px] text-sm leading-5 text-slate-600">{empty}</p>
      ) : (
        <div className="mt-1 flex flex-col divide-y divide-stone-100">
          {(expanded ? items : items.slice(0, limit)).map((item) => (
            <button
              key={item.id}
              type="button"
              className="group w-full min-w-0 rounded-xl py-2 text-left transition hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              onClick={() => onOpen(item)}
            >
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={`w-16 shrink-0 rounded-xl px-1 py-2 text-center tabular-nums ${
                    done ? "bg-slate-100" : sectionTone.date
                  }`}
                >
                  <div
                    className={`whitespace-nowrap text-sm font-bold ${
                      done ? "text-slate-500" : sectionTone.time
                    }`}
                  >
                    {calendarLabel(item.starts_at, language, "time")}
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-slate-600">
                    {calendarLabel(item.starts_at, language, "shortDate")}
                  </div>
                </div>
                <div className="min-w-0 flex-1 py-0.5">
                  <div className="flex min-w-0 items-start gap-1.5">
                    <span
                      className={`min-w-0 flex-1 text-base font-semibold leading-5 [overflow-wrap:anywhere] ${
                        done ? "line-through text-slate-500" : "text-slate-900"
                      }`}
                    >
                      {item.title}
                    </span>
                    {item.visibility === "private" ? (
                      <LockBadge label={t("scheduleVisibilityPrivate")} />
                    ) : null}
                    <ChevronRightIcon
                      className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={`tone-chip min-w-0 whitespace-normal break-words ${itemTypeTone(
                        item.item_type,
                      )}`}
                    >
                      {itemTypeLabel(item.item_type, t)}
                    </span>
                    <span className="meta-chip min-w-0 whitespace-normal break-words">
                      {t("scheduleAssignee")} · {item.assignee_nickname}
                    </span>
                    {item.assignee_response === "pending" && !done && (
                      <span className="tone-chip tone-chip-warning">{t("scheduleResponsePending")}</span>
                    )}
                    {item.recurrence_rule && item.recurrence_rule !== "none" ? (
                      <span className="meta-chip min-w-0 whitespace-normal break-words">
                        {recurrenceLabel(item.recurrence_rule, t)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </button>
          ))}
          {items.length > limit && (
            <button type="button" className="btn-ghost w-full" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? t("commonShowLess") : t("meExpandGroup", { count: items.length - limit })}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

type DashboardTone = "brand" | "amber" | "sky" | "slate";

function dashboardTone(tone: DashboardTone): {
  dot: string;
  date: string;
  time: string;
} {
  if (tone === "amber") {
    return {
      dot: "bg-amber-400",
      date: "bg-amber-50",
      time: "text-amber-700",
    };
  }
  if (tone === "sky") {
    return {
      dot: "bg-sky-400",
      date: "bg-sky-50",
      time: "text-sky-700",
    };
  }
  if (tone === "slate") {
    return {
      dot: "bg-slate-400",
      date: "bg-slate-100",
      time: "text-slate-600",
    };
  }
  return {
    dot: "bg-brand-500",
    date: "bg-brand-50",
    time: "text-brand-700",
  };
}

function itemTypeTone(type: string): string {
  if (type === "todo") return "tone-chip-private";
  if (type === "reminder") return "tone-chip-warning";
  return "tone-chip-success";
}

function LockBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-50 text-violet-600 ring-1 ring-violet-100">
      <span className="sr-only">{label}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-3.5 w-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    </span>
  );
}

function roleLabel(role: string, t: ReturnType<typeof useLanguage>["t"]): string {
  if (role === "mother") return t("roleMother");
  if (role === "child") return t("roleChild");
  return t("roleFather");
}

function itemTypeLabel(
  type: string,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (type === "todo") return t("scheduleTypeTodo");
  if (type === "reminder") return t("scheduleTypeReminder");
  return t("scheduleTypeSchedule");
}

function recurrenceLabel(
  rule: string,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (rule === "daily") return t("scheduleRepeatDaily");
  if (rule === "weekly") return t("scheduleRepeatWeekly");
  if (rule === "monthly") return t("scheduleRepeatMonthly");
  return t("scheduleRepeatNone");
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}
