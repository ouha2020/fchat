"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ArrowPathIcon, Bars2Icon, CheckCircleIcon, LockClosedIcon, MagnifyingGlassIcon, CalendarDaysIcon, UsersIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "@/components/LanguageProvider";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { membersHref, type MemberSource } from "@/lib/pageOrigin";
import type { LocalSession } from "@/lib/authLocal";
import type { FamilyMember } from "@/types/member";
import { XiaoyaGreeting } from "./XiaoyaGreeting";
import { useIntentLink } from "./useIntentLink";
import { PageNotifications } from "./FamilyNotifications";

type Props = {
  session: LocalSession;
  members: FamilyMember[];
  // Non-chat pages report success, failure or a superseded read (undefined).
  onRefresh: () => void | Promise<boolean | void>;
  source?: MemberSource;
  noteUnread?: number;
  scheduleCreate?: { onCreate: () => void; disabled: boolean };
  pageSearch?: ReturnType<typeof usePageSearch>["menu"];
  chat?: {
    buttonRef: Ref<HTMLButtonElement>;
    onFind: () => void;
    search: ReactNode;
    whisper: boolean;
    paused: boolean;
    refreshing: boolean;
    onSpeak: () => void;
    composerBusy: () => boolean;
    notifications: ReactNode;
  };
};

// Focus only after an explicit menu action. Restoring a filtered URL should
// neither open the keyboard nor move the user away from the selected date.
export function usePageSearch(disabled = false) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requested = useRef(false);
  useLayoutEffect(() => {
    if (open && requested.current) {
      inputRef.current?.focus({ preventScroll: true });
      requested.current = false;
    }
  }, [open]);
  function onFind() {
    window.scrollTo({ top: 0 });
    if (open) inputRef.current?.focus({ preventScroll: true });
    else {
      requested.current = true;
      setOpen(true);
    }
  }
  function close() {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  }
  return { open, setOpen, inputRef, close, menu: { buttonRef, onFind, disabled } };
}

export function RefreshPill({ refreshing }: { refreshing: boolean }) {
  const { t } = useLanguage();
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-brand-950 shadow-sm ring-1 ring-stone-200/70">
      {refreshing
        ? <ArrowPathIcon className="h-5 w-5 shrink-0 motion-safe:animate-spin" aria-hidden />
        : <CheckCircleIcon className="h-5 w-5 shrink-0 text-brand-700" aria-hidden />}
      {t(refreshing ? "chatRefreshing" : "chatRefreshSuccess")}
    </span>
  );
}

export default function FamilyHeader({ session, members, onRefresh, source, noteUnread, pageSearch, scheduleCreate, chat }: Props) {
  const { t } = useLanguage();
  const search = chat ?? pageSearch;
  const [status, setStatus] = useState<"busy" | "done" | "failed">();
  const refreshing = chat?.refreshing ?? status === "busy";
  useEffect(() => {
    if (!status || status === "busy") return;
    const timer = window.setTimeout(() => setStatus(undefined), status === "done" ? 1800 : 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function refresh() {
    if (refreshing) return;
    if (chat) {
      // Chat also handles pull-to-refresh, partial sync and offline recovery.
      void onRefresh();
      return;
    }
    setStatus("busy");
    try {
      const result = await onRefresh();
      setStatus(result === undefined ? undefined : result ? "done" : "failed");
    } catch {
      setStatus("failed");
    }
  }
  const intentLink = useIntentLink();
  const familyMenuRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open) familyMenuRef.current?.showModal();
  }, [open]);
  const currentMember = open ? members.find(member => member.id === session.member_id) : null;
  const searching = !!chat?.search;
  const Tag = chat ? "header" : "div";
  const bar = (
    <Tag className={searching ? "chat-topbar chat-paper-bg" : "chat-topbar"} data-searching={searching}>
      {chat?.search || (
        <button type="button" ref={search?.buttonRef} className="chat-family-trigger native-press"
          aria-label={t("chatFamilyMenu") + " · " + session.family_name}
          aria-haspopup="dialog" aria-expanded={open} title={session.family_name}
          onClick={() => setOpen(true)}>
          <Bars2Icon className="h-6 w-6" aria-hidden />
        </button>
      )}
      {chat && !chat.whisper ? (
        <XiaoyaGreeting
          paused={searching || open || chat.paused}
          composerBusy={chat.composerBusy}
          onSpeak={chat.onSpeak}
        />
      ) : chat && !searching && (
        <div className="flex min-w-0 flex-col items-center justify-self-center rounded-2xl bg-violet-50 px-2 py-1 text-violet-800">
          <LockClosedIcon className="h-7 w-7" aria-hidden />
          <span className="max-w-full truncate text-xs font-semibold">{t("inputWhisper")}</span>
        </div>
      )}
      {chat ? chat.notifications : <PageNotifications session={session} members={members} noteUnread={noteUnread} />}
    </Tag>
  );
  return <>
    {chat ? bar : <div className="family-header">
      {bar}
      <div role="status" aria-atomic="true" className="chat-refresh-status">
        {status === "failed" ? <span className="error-note">{t("chatRefreshFailed")}</span>
          : status && <RefreshPill refreshing={refreshing} />}
      </div>
    </div>}
    {open && <dialog ref={familyMenuRef} aria-labelledby="chat-family-name" className="chat-family-menu"
      onClose={() => setOpen(false)}
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="p-3">
        <div className="flex items-center gap-2 border-b border-stone-100 pb-2 pl-2">
          <MemberAvatarCircle session={session} avatarRef={currentMember?.avatar_url ?? null}
            name={currentMember?.nickname ?? session.nickname} ariaHidden
            className="h-10 w-10 shrink-0 rounded-full bg-brand-50 text-base font-semibold text-brand-950" />
          <div className="min-w-0 flex-1">
            <h1 id="chat-family-name" className="font-bold text-ink [overflow-wrap:anywhere]">{session.family_name}</h1>
            <p className="flex flex-wrap gap-x-2 text-sm text-slate-600">
              <span className="truncate">{currentMember?.nickname ?? session.nickname}</span>
              {members.length > 0 && <span>{t("membersCount", { count: members.filter(m => m.status === "active").length })}</span>}
            </p>
          </div>
          <button type="button" className="btn-icon inline-flex shrink-0 items-center justify-center rounded-full" aria-label={t("commonCancel")}
            onClick={() => familyMenuRef.current?.close()}>
            <XMarkIcon className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <Link {...intentLink(membersHref(source))} className="chat-family-action native-press"
          onClick={() => familyMenuRef.current?.close()}>
          <UsersIcon className="h-5 w-5 shrink-0" aria-hidden />
          <span>{t("membersTitle")}</span>
        </Link>
        {scheduleCreate && (
          <button type="button" className="chat-family-action native-press" disabled={scheduleCreate.disabled}
            onClick={() => {
              familyMenuRef.current?.close();
              scheduleCreate.onCreate();
            }}>
            <CalendarDaysIcon className="h-5 w-5 shrink-0" aria-hidden />
            <span>{t("scheduleNewForDay")}</span>
          </button>
        )}
        {search && (
          <button type="button" className="chat-family-action native-press" disabled={pageSearch?.disabled}
            onClick={() => {
              familyMenuRef.current?.close();
              search.onFind();
            }}>
            <MagnifyingGlassIcon className="h-5 w-5 shrink-0" aria-hidden />
            <span>{t("commonSearch")}</span>
          </button>
        )}
        <button type="button" className="chat-family-action native-press" disabled={refreshing}
          aria-busy={refreshing} onClick={() => { familyMenuRef.current?.close(); void refresh(); }}>
          <ArrowPathIcon className={refreshing ? "h-5 w-5 motion-safe:animate-spin" : "h-5 w-5"} aria-hidden />
          {t(refreshing ? "chatRefreshing" : "meRefresh")}
        </button>
      </div>
    </dialog>}
  </>;
}
