"use client";
import Link from "next/link";
import { useState } from "react";
import { useLanguage } from "../LanguageProvider";
import { useToast } from "../Toast";
import { noteCopy } from "@/lib/notes/copy";
import { noteLabel } from "@/lib/notes/labels";
import { noteCommand, progress } from "@/lib/notes/commands";
import { useNoteBoard } from "@/lib/notes/useNoteBoard";
import { changeNote } from "@/lib/notes/service";
import type { FamilyMember } from "@/types/member";
import type { LocalSession } from "@/lib/authLocal";
import type { NoteBoard } from "@/lib/notes/model";
import NoteEditor from "./NoteEditor";
import NoteSheet from "./NoteSheet";

export default function NoteAssistant({ command, members, session, close }: {
  command: string; members: FamilyMember[]; session: LocalSession; close: () => void;
}) {
  const { language, t } = useLanguage();
  const l = noteCopy[language];
  const { board, failed, refresh } = useNoteBoard(session);
  return board ? <Answer command={command} members={members} session={session} close={close} board={board}
    refresh={refresh} retrySync={failed ? () => { void refresh(); } : undefined} /> :
    <NoteSheet title={l.assistant} close={close}>{failed ? l.error : t("commonLoading")}</NoteSheet>;
}

function Answer({command, members, session, close, board, refresh, retrySync}: {
  command: string; members: FamilyMember[]; session: LocalSession; close: () => void; board: NoteBoard;
  refresh: () => Promise<NoteBoard | undefined>;
  retrySync?: () => void;
}) {
  const { language } = useLanguage();
  const l = noteCopy[language], label = noteLabel[language];
  const toast = useToast();
  const { notes } = board;
  const [initial] = useState(() => noteCommand(command,language,session.member_id,members,notes));
  const accessible = (id: string) => notes.some(n => n.id===id && !n.archived);
  if (initial.kind==="preview") {
    return <NoteEditor assistant initial={initial.draft} members={members} session={session} board={board} close={close} retrySync={retrySync}
      save={async draft => {
        try {
          await changeNote(session,{action:"save",data:draft});
        } catch (error) {
          if ((error as Error)?.message?.startsWith("note_")) await refresh();
          throw error;
        }
        toast.success(label.name+" ✓");
        close();
      }} />;
  }
  if (retrySync) return <NoteSheet title={l.assistant} close={close}>
    <p role="alert">{l.error}</p><button className="btn-secondary" onClick={retrySync}>{l.retry}</button>
  </NoteSheet>;
  const results = initial.kind==="results" ? notes.filter(n => initial.notes.some(i => i.id===n.id) && accessible(n.id)) : [];
  return <NoteSheet title={l.assistant} close={close}>
    {results.map(n => <Link className="nt-summary" key={n.id} href={`/notes?item=${n.id}`}>
      <strong className="min-w-0 flex-1">{n.title}</strong>{progress(n,label.completed)}
    </Link>)}
    {!results.length && initial.kind!=="open" && <p className="nt-hint mb-3">{l.unknown}</p>}
    <Link className="btn-primary w-full" href={initial.kind==="open" ? initial.url : "/notes"}>
      {initial.kind==="open" && initial.url.endsWith("=1") ? l.pending : label.open}
    </Link>
  </NoteSheet>;
}
