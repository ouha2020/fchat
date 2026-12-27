"use client";

import { useMemo, useState } from "react";
import { CheckCircleIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import type { LocalSession } from "@/lib/authLocal";
import type { Note, NoteSummary } from "@/lib/notes/model";
import { categories, noteCopy } from "@/lib/notes/copy";
import { useNotePages } from "@/lib/notes/useNotePages";
import { useLanguage } from "../LanguageProvider";
import { Art } from "./NoteSheet";

export default function NoteHistory({ session, nonce, count, legacy, search, category, open }: {
  session: LocalSession; nonce?: string; count: number; legacy: Note[]; search: string;
  category: string | null; open: (id: string) => void;
}) {
  const { language, t } = useLanguage();
  const l = noteCopy[language];
  const [expanded, expand] = useState(false);
  const [limit, setLimit] = useState(30);
  const query = useMemo(() => ({
    view: "history" as const, search, category, labels: categories.filter(k => !!search && l[k].toLowerCase().includes(search)),
  }), [search, category, l]);
  const page = useNotePages<NoteSummary>(session, nonce, expanded ? query : undefined);
  const rows: NoteSummary[] = !expanded ? [] : nonce ? page.rows : legacy.slice(0, limit).map(n => ({
    id: n.id, title: n.title, sticker: n.sticker, day: n.day,
    total: n.items.length, checked: n.items.filter(r => r.by).length, missed: n.missed_days?.length,
  }));
  const more = nonce ? page.more : legacy.length > limit;
  return <details className="nt-section" onToggle={e => expand(e.currentTarget.open)}>
    <summary className="cursor-pointer py-3 font-semibold">
      {l.past}{nonce && (search || category !== null) ? "" : " (" + count + ")"}
    </summary>
    {expanded && <div className="nt-summaries">
      {rows.map(n => <button key={n.id} className="nt-summary" onClick={() => open(n.id)}>
        <Art sticker={n.sticker} /><span className="min-w-0 flex-1">
          <strong>{n.title || l.list}</strong>
          <small>{n.day} · {n.checked}/{n.total}{!!n.missed && " · " + l.missedDays + " " + n.missed}</small>
        </span>
        {n.total > 0 && n.checked === n.total && <CheckCircleIcon className="h-6 w-6 text-brand-700" />}
        <ChevronRightIcon className="h-5 w-5" />
      </button>)}
      {page.loading ? <p role="status">{t("commonLoading")}</p> : page.failed || more ?
        <button className="btn-secondary w-full" onClick={nonce ? page.loadMore : () => setLimit(n => n + 30)}>
          {page.failed ? l.retry : l.loadMore}
        </button> : !rows.length && <p className="nt-hint">{l.historyEmpty}</p>}
    </div>}
  </details>;
}
