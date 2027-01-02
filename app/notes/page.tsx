"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppLoading from "@/components/AppLoading";
import { useLanguage } from "@/components/LanguageProvider";
import NotesBoard from "@/components/notes/NotesBoard";
import FamilyHeader from "@/components/ui/FamilyHeader";
import FamilyDock from "@/components/ui/FamilyDock";
import PageHeader from "@/components/ui/PageHeader";
import { noteLabel } from "@/lib/notes/labels";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { validateMemberPage } from "@/lib/documentMemberCheck";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext } from "@/lib/messageCacheLifecycle";
import { listMembers } from "@/lib/memberService";
import { useNoteBoard } from "@/lib/notes/useNoteBoard";
import { noteCopy } from "@/lib/notes/copy";
import type { FamilyMember } from "@/types/member";

export default function NotesPage() {
  return <Suspense fallback={<AppLoading message="" />}><Entry /></Suspense>;
}

function Entry() {
  const { language, t } = useLanguage();
  const router = useRouter();
  const [identity, setIdentity] = useState<LocalSession | null>(null);
  const [people, setPeople] = useState<FamilyMember[]>();
  const [issue, setIssue] = useState(false);
  const { board, failed, refresh } = useNoteBoard(identity);
  useEffect(() => {
    const local = loadSession();
    if (!local) { router.replace("/"); return; }
    const context = captureMessageCacheContext(local);
    let alive = true;
    const current = () => alive && isMessageContextCurrent(context);
    const expired = () => {
      alive = false;
      setIdentity(null);
      setPeople(undefined);
      router.replace("/");
    };
    const unwatch = watchMessageContext(context, expired);
    void validateMemberPage("/notes", local, context).then(async fresh => {
      if (!current()) return;
      if (!fresh || fresh.family_id !== local.family_id || fresh.member_id !== local.member_id) {
        clearSession();
        expired();
        return;
      }
      saveSession(fresh);
      setIdentity(fresh);
      const roster = await listMembers(fresh);
      if (current()) setPeople(roster);
    }).catch(() => { if (current()) setIssue(true); });
    return () => { alive = false; unwatch(); };
  }, [router]);

  if (issue || (failed && !board)) return <main className="app-page">
    {identity && <FamilyHeader source="notes" session={identity} members={people ?? []} noteUnread={0} onRefresh={() => location.reload()} />}
    <PageHeader title={noteLabel[language].name} backLabel={identity ? undefined : t("commonBackToChat")} />
    <div className="section-card text-center">
      <p className="text-sm leading-relaxed text-slate-600" role="alert">{noteCopy[language].error}</p>
      <button className="btn-secondary mt-3" onClick={() => location.reload()}>{noteCopy[language].retry}</button>
    </div>
    {identity && <FamilyDock session={identity} current="/notes" />}
  </main>;
  if (!identity || !people || !board) return <AppLoading message={t("commonLoading")} />;
  return <NotesBoard session={identity} members={people} board={board} refresh={refresh} offline={!!failed} />;
}
