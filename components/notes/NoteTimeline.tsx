"use client";

import { useState } from "react";
import type { LocalSession } from "@/lib/authLocal";
import { useNotePages } from "@/lib/notes/useNotePages";
import { CheckIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import { completionActivity, type ActivityRow, type NoteBoard } from "@/lib/notes/model";
import { noteCopy } from "@/lib/notes/copy";
import { useLanguage } from "../LanguageProvider";
import { Art } from "./NoteSheet";

const activity = { view: "activity" } as const;

export default function NoteTimeline({ board, session, members, open }: {
  board: NoteBoard;
  session: LocalSession;
  members: FamilyMember[];
  open: (id: string) => void;
}) {
  const { language, t } = useLanguage();
  const memberId = session.member_id;
  const [limit, setLimit] = useState(30);
  const page = useNotePages<ActivityRow>(session, board.nonce, activity);
  const legacy = board.nonce ? [] : completionActivity(board, memberId);
  const events: ActivityRow[] = board.nonce ? page.rows : legacy.slice(0, limit).map(event => ({
    ...event, note: { ...event.note, total: event.note.items.length },
  }));
  const more = board.nonce ? page.more : legacy.length > limit;
  const l = noteCopy[language];
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const date = new Intl.DateTimeFormat(language, { year: "numeric", month: "short", day: "numeric", weekday: "short" });
  const groups = new Map<string, ActivityRow[]>();
  const names = new Map(members.map(m => [m.id, m.nickname]));
  for (const event of events) {
    const day = new Date(event.at).toDateString();
    const group = groups.get(day) ?? [];
    group.push(event);
    groups.set(day, group);
  }

  if (!groups.size && !page.loading && !page.failed) return <p className="nt-hint">{l.emptyInbox}</p>;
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
              <span className="nt-brief">{note.total}/{note.total}{lastItem && " · " + lastItem}</span>
            </span>
            {note.sticker ? <Art sticker={note.sticker} /> : <ChevronRightIcon className="m-auto h-5 w-5" aria-hidden />}
          </button>
        </li>
      ))}</ol>
    </section>
  )}
    {page.loading ? <p role="status">{t("commonLoading")}</p> : (page.failed || more) &&
      <button className="btn-secondary w-full" onClick={board.nonce ? page.loadMore : () => setLimit(n => n + 30)}>
        {page.failed ? l.retry : l.loadMore}
      </button>}
  </div>;
}
