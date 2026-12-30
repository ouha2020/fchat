"use client";

import { memberLoadMessage, type MemberLoadError } from "@/lib/memberLoadError";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import MemberSearch, { matchesMember } from "@/components/ui/MemberSearch";
import { useListReturn } from "@/components/ui/useListReturn";
import PageHeader from "@/components/ui/PageHeader";

import { LockClosedIcon } from "@/components/ui/FamilyIcons";
import Xiaoya from "@/components/ui/Xiaoya";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import AppLoading from "@/components/AppLoading";
import { useLanguage } from "@/components/LanguageProvider";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { useDialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import RoleBadge from "@/components/RoleBadge";
import { getAccountSession, removeMemberWithAccount } from "@/lib/accountClient";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { validateMemberPage } from "@/lib/documentMemberCheck";
import { formatRelative } from "@/lib/format";
import { listMembers } from "@/lib/memberService";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { pageOrigin } from "@/lib/pageOrigin";
import { getMemberRealtime } from "@/lib/memberRealtime";
import { isSupabaseConfigured } from "@/lib/supabaseConfig";
import type { FamilyMember } from "@/types/member";

export default function MembersPage() {
  return (
    <Suspense fallback={<AppLoading tone="members" message="" />}>
      <MembersContent />
    </Suspense>
  );
}

function MembersContent() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  const [session, setSession] = useState<LocalSession | null>(null);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadIssue, setLoadError] = useState<MemberLoadError | null>(null);
  const loadError = memberLoadMessage(loadIssue, language);
  const [retryNonce, setRetryNonce] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const fromMe = pageOrigin(useSearchParams()).source === "me";
  const childOrigin = fromMe ? "from=members&membersFrom=me" : "from=members";
  const [query, setQuery] = useState("");
  const [sortByName, setSortByName] = useState(false);
  const { rememberLink } = useListReturn("members", session, !loading && !loadError);
  const refreshVersion = useRef(0);
  const removing = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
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
    const localSession = local;
    const context = captureMessageCacheContext(local);
    const isCurrent = () => !cancelled && isMessageContextCurrent(context);

    async function run() {
      try {
        const fresh = await validateMemberPage("/members", localSession, context);
        if (!isCurrent()) return;
        if (!fresh) {
          clearSession();
          setSession(null);
          setLoadError("chatSessionExpired");
          setLoading(false);
          return;
        }
        saveSession(fresh);
        setSession(fresh);
        const rows = await listMembers(fresh);
        if (!isCurrent()) return;
        setMembers(rows);
      } catch (err) {
        if (isCurrent()) {
          setLoadError({ error: err, fallback: "chatLoadFailed" });
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }

    queueMicrotask(() => { if (!cancelled) void run(); });
    return () => {
      cancelled = true;
    };
  }, [retryNonce, router]);

  // Live-sync the member list so other admins see removals immediately.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const context = captureMessageCacheContext(session);
    const refresh = () => {
      if (cancelled || !isMessageContextCurrent(context)) return;
      const version = ++refreshVersion.current;
      void listMembers(session).then((rows) => {
        if (!cancelled && refreshVersion.current === version && isMessageContextCurrent(context)) setMembers(rows);
      }).catch(() => undefined);
    };
    const sb = getMemberRealtime();
    const channel = sb
      .channel(`members-page:${session.family_id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "family_members",
          filter: `family_id=eq.${session.family_id}`,
        },
        refresh,
      )
      .subscribe();
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      refresh();
    }, 10000);
    return () => {
      cancelled = true;
      sb.removeChannel(channel);
      window.clearInterval(interval);
    };
  }, [session]);

  async function handleRemove(target: FamilyMember) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    if (target.id === session.member_id) {
      toast.info(t("membersCannotRemoveSelf"));
      return;
    }
    const ok = await dialog.confirm({
      title: t("membersRemove"),
      message: t("membersRemoveConfirm", { nickname: target.nickname }),
      confirmLabel: t("membersRemove"),
      danger: true,
    });
    if (!ok || removing.current || !session.is_admin || !isMessageContextCurrent(context)) return;
    removing.current = true;
    setBusyId(target.id);
    try {
      const { data } = await getAccountSession();
      if (!isMessageContextCurrent(context)) return;
      if (!data.session) {
        toast.info(t("authNeedOwnerLogin"));
        router.push("/login");
        return;
      }
      await removeMemberWithAccount(session, target.id);
      if (!isMessageContextCurrent(context)) return;
      refreshVersion.current++;
      setMembers((prev) => prev.filter((m) => m.id !== target.id));
      toast.success(t("membersRemoved", { name: target.nickname }));
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
    } finally {
      removing.current = false;
      if (isMessageContextCurrent(context)) setBusyId(null);
    }
  }

  if (loading) {
    return <AppLoading tone="members" message={t("commonLoading")} />;
  }

  const visible = members.filter((member) => matchesMember(member.nickname, query));
  if (sortByName) visible.sort((a, b) => a.nickname.localeCompare(b.nickname, language));
  return (
    <div className="app-page" onClickCapture={rememberLink}>
      <PageHeader title={t("membersTitle")} backHref={fromMe ? "/me" : "/chat"}
        backLabel={t(fromMe ? "settingsBackToMe" : "commonBackToChat")} subtitle={session?.family_name}
        action={!loadError && session?.is_admin ? (
          <Link href={`/me?${childOrigin}#settings`} className="btn-primary !max-w-[42%]">{t("membersInvite")}</Link>
        ) : null} />

      {loadError ? (
        <div className="section-card text-center">
          <h2 className="text-lg font-bold text-slate-900">
            {t("chatLoadFailedTitle")}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            {loadError}
          </p>
          <div className="mt-5 grid grid-cols-1 gap-3 min-[390px]:grid-cols-2">
            <button
              type="button"
              className="btn-primary min-w-0"
              onClick={() => setRetryNonce((value) => value + 1)}
            >
              {t("chatRetry")}
            </button>
            <button
              type="button"
              className="btn-secondary min-w-0"
              onClick={() => {
                clearSession();
                router.replace("/");
              }}
            >
              {t("chatBackHome")}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Start a fresh document for this one-shot address. A cached /chat
              transition can restore the family composer while keeper=1 is
              being consumed, changing the audience before the first send. */}
          <a
            href="/chat?keeper=1"
            className="native-press flex min-w-0 items-center gap-3 rounded-[18px] bg-brand-100 px-4 py-3 text-brand-950 transition hover:bg-brand-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            aria-label={t("keeperTalk")}
            aria-describedby="keeper-name keeper-description"
          >
            <Xiaoya className="h-14 w-14 bg-white/75" pose="wave" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="flex flex-wrap items-center gap-1.5 text-base font-bold">
                <span id="keeper-name">{t("xiaoyaName")}</span>
                <span className="rounded-full bg-white/80 px-2 py-1 text-xs font-medium text-brand-800">
                  {t("keeperName")}
                </span>
              </span>
              <span id="keeper-description" className="mt-1 block text-sm leading-5 text-brand-800">
                {t("membersKeeperDescription")}
              </span>
              <span className="mt-1.5 flex items-center gap-1 text-sm font-semibold text-brand-800">
                {t("keeperTalk")}
                <ChevronRightIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              </span>
            </span>
          </a>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink" aria-live="polite">{t("membersCount", { count: visible.length })}</h2>
            {members.length > 1 ? (
              <button type="button" aria-pressed={sortByName} className="choice-button"
                onClick={() => setSortByName((value) => !value)}>{t("membersSortName")}</button>
            ) : null}
          </div>
          {members.length > 4 || query ? <MemberSearch value={query} onChange={setQuery} /> : null}
          {visible.length === 0 ? (
            <div className="status-note flex flex-wrap items-center justify-between gap-2">
              {t("chatNoPerson")}
              {query && <button className="btn-secondary" type="button" onClick={() => setQuery("")}>{t("scheduleClearSearch")}</button>}
            </div>
          ) : null}
          <ul className="surface-group divide-y divide-stone-100">
            {visible.map((m) => (
              <li
                key={m.id}
                className="flex flex-col gap-1 px-3 py-3 min-[430px]:flex-row min-[430px]:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Link className="shrink-0 rounded-full" href={`/album?member=${encodeURIComponent(m.id)}&${childOrigin}`}
                    aria-label={t("albumOpenAria") + " · " + m.nickname}>
                  <MemberAvatarCircle
                    session={session}
                    avatarRef={m.avatar_url}
                    name={m.nickname}
                    className="h-12 w-12 rounded-full bg-brand-50 text-lg font-semibold text-brand-800"
                  />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="min-w-0 max-w-full break-words font-semibold leading-5 text-slate-900">
                        {m.nickname}
                      </span>
                      <RoleBadge role={m.role} />
                      {m.is_admin ? (
                        <span className="status-badge status-badge-success">
                          {t("membersAdmin")}
                        </span>
                      ) : null}
                      {session?.member_id === m.id ? (
                        <span className="status-badge status-badge-muted">
                          {t("membersMe")}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 text-xs leading-5 text-slate-600">
                      <span>{t("membersLastActive", { time: formatRelative(m.last_active_at, language) })}</span>
                      <Link href={`/schedule?view=week&assignee=${encodeURIComponent(m.id)}&${childOrigin}`}
                        aria-label={t("membersPlans", { name: m.nickname })}
                        className="inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-brand-700">
                        {t("chatNavSchedule")}<ChevronRightIcon className="h-4 w-4" aria-hidden />
                      </Link>
                    </div>
                  </div>
                </div>
                {session?.member_id !== m.id ? (
                  <div className="ml-[60px] flex min-w-0 flex-wrap items-center justify-between gap-3 min-[430px]:ml-0 min-[430px]:max-w-[44%]">
                    <Link
                      href={`/chat?whisper=${encodeURIComponent(m.id)}`}
                      className="inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full bg-violet-50 px-4 text-sm font-semibold text-violet-800 shadow-none ring-1 ring-violet-100 transition hover:bg-violet-100 active:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-700"
                      aria-label={`${t("membersSendWhisper")} ${m.nickname}`}
                      title={`${t("membersSendWhisper")} ${m.nickname}`}
                    >
                      <LockClosedIcon className="h-6 w-6 shrink-0" aria-hidden="true" />
                      {t("membersSendWhisper")}
                    </Link>
                    {session?.is_admin ? (
                      <button
                        type="button"
                        className="btn-ghost ml-auto min-h-11 min-w-0 px-3 text-sm !text-rose-700 hover:bg-rose-50"
                        disabled={!!busyId} aria-busy={busyId === m.id}
                        onClick={() => handleRemove(m)}
                      >
                        {busyId === m.id ? t("membersRemoving") : t("membersRemove")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
