"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppLoading from "@/components/AppLoading";
import { useLanguage } from "@/components/LanguageProvider";
import NotesBoard from "@/components/notes/NotesBoard";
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

  if (issue || failed) return <main className="app-page space-y-4">
    <p className="status-note" role="alert">{noteCopy[language].error}</p>
    <button className="btn-primary" onClick={() => location.reload()}>{noteCopy[language].retry}</button>
    <Link className="btn-secondary" href="/chat">{t("commonBackToChat")}</Link>
  </main>;
  if (!identity || !people || !board) return <AppLoading message={t("commonLoading")} />;
  return <NotesBoard session={identity} members={people} board={board} refresh={refresh} />;
}
