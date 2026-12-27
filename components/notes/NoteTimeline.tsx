"use client";

import { CheckIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import { completionActivity, type CompletionActivity, type NoteBoard } from "@/lib/notes/model";
import { noteCopy } from "@/lib/notes/copy";
import { useLanguage } from "../LanguageProvider";
import { Art } from "./NoteSheet";

export default function NoteTimeline({ board, memberId, members, open }: {
  board: NoteBoard;
  memberId: string;
  members: FamilyMember[];
  open: (id: string) => void;
}) {
  const { language } = useLanguage();
  const l = noteCopy[language];
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const date = new Intl.DateTimeFormat(language, { year: "numeric", month: "short", day: "numeric", weekday: "short" });
  const groups = new Map<string, CompletionActivity[]>();
  const names = new Map(members.map(m => [m.id, m.nickname]));
  for (const event of completionActivity(board, memberId)) {
    const day = new Date(event.at).toDateString();
    const group = groups.get(day) ?? [];
    group.push(event);
    groups.set(day, group);
  }

  if (!groups.size) return <p className="nt-hint">{l.emptyInbox}</p>;
  return <div className="nt-timeline">{Array.from(groups, ([day, events]) =>
    <section key={day}>
      <h3>{day === today.toDateString() ? l.today : day === yesterday.toDateString() ? l.yesterday : null}
        <small>{date.format(new Date(events[0].at))}</small>
      </h3>
      <ol>{events.map(({ note, at, actor, unread, lastItem }) => (
        <li key={note.id}>
          <button className="nt-moment" data-unread={unread} onClick={() => open(note.id)}>
            <time dateTime={at}>{time.format(new Date(at))}</time>
            <span className="nt-node"><CheckIcon aria-hidden /></span>
            <span className="min-w-0">
              <span className="nt-actor">
                {actor === memberId ? l.completedByMe : l.completedBy.replace("{name}", () => names.get(actor) ?? "—")}
                {unread && <em>{l.unread}</em>}
              </span>
              <strong>{note.title || l.list}</strong>
              <span className="nt-brief">{note.items.length}/{note.items.length}{lastItem && " · " + lastItem}</span>
            </span>
            {note.sticker ? <Art sticker={note.sticker} /> : <ChevronRightIcon className="m-auto h-5 w-5" aria-hidden />}
          </button>
        </li>
      ))}</ol>
    </section>
  )}</div>;
}
