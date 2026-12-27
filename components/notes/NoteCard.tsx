"use client";
import type { LocalSession } from "@/lib/authLocal";
import type { PendingTick } from "@/lib/notes/useNoteTicks";
import { orderedBlocks, type EditorBlock } from "@/lib/notes/blocks";
import NoteAttachment from "./NoteAttachment";
import { useState } from "react";
import { ArrowPathIcon, BellIcon, BookmarkIcon, EllipsisHorizontalIcon, LockClosedIcon, UsersIcon } from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import { done, readers, type Note, type NoteItem } from "@/lib/notes/model";
import { categoryLabel, noteCopy, schedule } from "@/lib/notes/copy";
import { useLanguage } from "../LanguageProvider";
import { Art } from "./NoteSheet";

export default function NoteCard({ note, session, members, open, more, tick, busy, pending, detail = false }: {
  note: Note; session: LocalSession; members: FamilyMember[]; open?: () => void; more?: () => void;
  pending?: ReadonlyMap<string, PendingTick>;
  tick?: (row: NoteItem) => void; busy: boolean; detail?: boolean;
}) {
  const me = session.member_id;
  const { language } = useLanguage();
  const l = noteCopy[language];
  const [expanded, expand] = useState(false);
  function optimistic(row: NoteItem) {
    const job = pending?.get(row.id);
    if (!job || job.phase === "retry" || job.original.text !== row.text || job.original.by !== row.by || job.original.at !== row.at) return;
    return job.checked;
  }
  const count = note.items.filter(r => optimistic(r) ?? !!r.by).length;
  const who = (id: string) => members.find(m => m.id === id)?.nickname ?? "—";
  const audience = readers(note, members, note.author_id);
  const recipients = [note.author_id, ...audience.map(m => m.id)].filter(id => id !== me).map(who);
  const scope = note.audience === null ? l.everyone : !note.audience.length ? l.private : recipients.join("、") || l.selected;
  const title = note.title || (note.kind === "text" ? l.untitled : l.list);
  const sorted = [...note.items].sort((a,b) => Number(!!a.by)-Number(!!b.by));
  const mixed = !!note.blocks?.length;
  const blocks: EditorBlock[] = mixed ? orderedBlocks(note) : sorted.map(r=>({type:"item" as const,...r}));
  const folded = !detail && blocks.length>5;
  const label = <>{note.pinned && <BookmarkIcon className="mr-1 inline h-4 w-4" />}{title}</>;
  const time = (stamp: string) => new Date(stamp).toLocaleTimeString(language,{ hour:"2-digit",minute:"2-digit",hour12:false });
  return <article className="nt-paper" data-color={note.color} aria-label={title}>
    <div className="nt-row">
      {detail ? <h3 className="nt-title">{label}</h3> :
        <button className="nt-title" onClick={open}>{label}</button>}
      <span className="nt-scope">{note.audience?.length === 0 ? <LockClosedIcon /> : <UsersIcon />}
        <span>{scope}</span></span>
      {more && <button className="nt-tool" aria-label={l.more+" · "+title} onClick={more}><EllipsisHorizontalIcon /></button>}
    </div>
    {note.kind==="list" && <div className="nt-meta">
      {!!note.weekdays.length && <span><ArrowPathIcon />{schedule(note.weekdays,l)} · {note.day}</span>}
      {!note.archived && !done(note) && note.notify && !!recipients.length &&
        <span><BellIcon />{l.notify} {recipients.join("、")}</span>}
    </div>}
    {note.archived && !!note.missed_days?.length && <details className="nt-hint">
      <summary className="cursor-pointer py-2">{l.missedDays} ({note.missed_days.length})</summary>
      <p>{note.missed_days.join(" · ")}</p>
    </details>}
    <div className="nt-contents" data-mixed={mixed}>
      <div className="min-w-0 flex-1">
        {!mixed && note.kind==="text" && (detail ? <p className="whitespace-pre-wrap">{note.body}</p> :
          <button className="nt-body" aria-label={title} onClick={open}>{note.body}</button>)}
        {blocks.slice(0,folded && !expanded ? 5 : undefined).map(r => {
          if (r.type==="text") return <p key={r.id} className="nt-paragraph" data-style={r.style}>{r.text}</p>;
          if (r.type!=="item") return <NoteAttachment key={r.id} session={session} noteId={note.id} media={r}/>;
          const target = optimistic(r);
          const phase = pending?.get(r.id)?.phase;
          return <label className="nt-check" key={r.id}>
            <input type="checkbox" checked={target ?? !!r.by} aria-busy={phase === "sending"} aria-label={r.text}
              disabled={busy || phase === "sending" || phase === "retry" || !tick || (!!r.by && r.by!==me)}
              onChange={() => tick?.(r)} />
            <span>{r.text}{phase === "sending" ? <small>{l.syncing}</small>
              : phase === "retry" ? <small>{l.syncFailed}</small>
              : (target ?? r.by) && <small>{who(r.by ?? me)} {r.at && time(r.at)}</small>}</span>
          </label>;
        })}
        {folded && <button className="nt-inline" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? l.less : l.detail+" ("+blocks.length+")"}</button>}
      </div>
      <Art sticker={note.sticker} />
    </div>
    <div className="nt-foot">
      <span>{who(note.author_id)} · {categoryLabel(note.category,l) || note.day}</span>
      {note.items.length>0 && <span className="nt-progress">
        <progress max={note.items.length} value={count} aria-label={title} />{count} / {note.items.length}
      </span>}
    </div>
  </article>;
}
