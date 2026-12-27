"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  BellIcon, BookmarkIcon, ChevronRightIcon, ClipboardDocumentListIcon, DocumentDuplicateIcon,
  EllipsisHorizontalIcon, MagnifyingGlassIcon, PaperAirplaneIcon, PencilSquareIcon, PlusIcon,
  RectangleStackIcon, TrashIcon, CheckCircleIcon,
} from "@heroicons/react/24/outline";
import type { LocalSession } from "@/lib/authLocal";
import type { FamilyMember } from "@/types/member";
import { done, fromTemplate, newDraft, readers, type Note, type NoteDraft, type NoteItem, type NoteBoard, type NoteChange } from "@/lib/notes/model";
import { changeNote } from "@/lib/notes/service";
import { templates } from "@/lib/notes/templates";
import { categories, categoryLabel, noteCopy } from "@/lib/notes/copy";
import { noteLabel } from "@/lib/notes/labels";
import { useLanguage } from "../LanguageProvider";
import PageHeader from "../ui/PageHeader";
import PageEmptyState from "../ui/PageEmptyState";
import NoteSheet, { Art } from "./NoteSheet";
import NoteEditor from "./NoteEditor";
import { privateCopy } from "@/lib/notes/blocks";
import NoteTimeline from "./NoteTimeline";
import NoteCard from "./NoteCard";

type Panel = "templates" | "more" | "share" | "view" | "delete" | "inbox";
export default function NotesBoard({ session, members, board, refresh }: {
  session: LocalSession; members: FamilyMember[]; board: NoteBoard; refresh: () => Promise<void>;
}) {
  const { language, t } = useLanguage();
  const l = noteCopy[language], label = noteLabel[language];
  const me = session.member_id;
  const params = useSearchParams();
  const [selected, select] = useState(params.get("item"));
  const [panel, show] = useState<Panel | null>(params.has("item") ? "view" : params.has("inbox") ? "inbox" : null);
  const [editor, edit] = useState<NoteDraft>();
  const [search, toggleSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string|null>(null);
  const [categoriesOpen,showCategories] = useState(false);
  const [completedOnly,setCompleted] = useState(false);
  const [returnToInbox,backToInbox] = useState(false);
  const [pendingOnly, setPending] = useState(params.has("pending"));
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [notice, say] = useState<{ text: string; undo?: NoteChange }>();
  const { notes, inbox } = board;
  const current = notes.find(n => n.id === selected);
  const unread = inbox.filter(n => !n.read).length;
  const allTemplates = useMemo(() => templates(language), [language]);
  const mine = notes.filter(n => n.kind === "template");
  const labels = new Set<string>([...categories,...notes.map(n => n.category).filter(Boolean)]);
  const rows = notes.filter(n => n.kind !== "template" && (filter===null || n.category===filter)
    && [n.title,n.body,categoryLabel(n.category,l),...n.items.map(r => r.text)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const active = rows.filter(n => !n.archived);
  const pending = completedOnly ? [] : active.filter(n => n.kind==="list" && !done(n));
  const text = pendingOnly || completedOnly ? [] : active.filter(n => n.kind==="text");
  const completed = pendingOnly ? [] : active.filter(done);
  const history = pendingOnly || completedOnly ? [] : rows.filter(n => n.archived).sort((a,b) => b.day.localeCompare(a.day));
  const selectedNotice = inbox.find(n => n.id===selected && !n.read);
  useEffect(() => {
    if (panel==="view" && selectedNotice && current) {
      void changeNote(session, { action:"read", data:{ id:current.id } }).then(refresh).catch(() => undefined);
    }
  }, [session, panel, current, selectedNotice, refresh]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => say(undefined), 4800);
    return () => clearTimeout(id);
  }, [notice]);

  function open(next: Panel | null, target?: string) {
    setError("");
    show(next);
    select(target ?? null);
    say(undefined);
    if(next!=="view")backToInbox(false);
    if (!next && (params.has("item") || params.has("inbox"))) historyReset();
  }
  function historyReset() { window.history.replaceState(null, "", "/notes"); }
  function begin(draft: NoteDraft) { open(null); edit(draft); }
  async function mutate(op: NoteChange) {
    if (saving.current) throw new Error("busy");
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await changeNote(session,op);
      await refresh();
      return result;
    } catch (e) {
      const reason = (e as Error)?.message;
      if (reason?.startsWith("note_") || reason==="invalid_audience") {
        await refresh();
        setError(l.denied);
      } else setError(l.error);
      throw e;
    } finally {
      saving.current=false;
      setBusy(false);
    }
  }
  function act(op: NoteChange, success?: () => void) {
    void mutate(op).then(success).catch(() => undefined);
  }
  function tick(n: Note, row: NoteItem) {
    say(undefined);
    const data = { id:n.id, item:row.id, checked:!row.by, revision:n.revision };
    void mutate({ action:"tick", data }).then(result => {
      if (data.checked && n.items.every(i => i.id===row.id || i.by)) {
        say({ text:(result.notify ? l.notified : label.completed)+" · "+n.items.length+"/"+n.items.length,
          undo:{ action:"tick", data:{ ...data, checked:false, revision:n.revision+1 } } });
      }
    }).catch(() => undefined);
  }
  function card(n: Note, detail = false) {
    return <NoteCard key={n.id} note={n} members={members} session={session} busy={busy} detail={detail}
      open={() => open("view",n.id)} more={!detail && n.author_id===me ? () => open("more",n.id) : undefined}
      tick={n.archived ? undefined : row => tick(n,row)} />;
  }
  const errorView = error && <p role="alert" className="nt-error">{error}</p>;
  function group(title: string, list: Note[]) {
    return !!list.length && <section className="nt-section">
      <h2 className="text-ink">{title} <small className="meta-chip">{list.length}</small></h2>
      {list.map(n => card(n))}
    </section>;
  }
  function summary(n: Note) {
    return <button key={n.id} className="nt-summary" onClick={() => open("view",n.id)}>
      <Art sticker={n.sticker} /><span className="min-w-0 flex-1">
        <strong>{n.title || l.list}</strong>
        <small>{n.day} · {n.items.filter(r => r.by).length}/{n.items.length}</small></span>
      {done(n) && <CheckCircleIcon className="h-6 w-6 text-brand-700" />}<ChevronRightIcon className="h-5 w-5" />
    </button>;
  }
  const targets = current ? readers(current,members,current.author_id) : [];
  const owner = current && current.author_id===me && !current.archived;
  const close = () => { if (!busy) open(panel==="view" && returnToInbox?"inbox":null); };
  function resetFilters(){setPending(false);setCompleted(false);setFilter(null);setQuery("")}
  const empty = !notes.some(n => n.kind !== "template") && !pendingOnly && !completedOnly && filter===null && !query.trim();
  const newButton = (
    <button className="btn-primary native-press" onClick={() => begin(newDraft("text"))}>
      <PlusIcon className="h-5 w-5 shrink-0" aria-hidden />{l.new}
    </button>
  );
  const templatesButton = (
    <button className="btn-secondary native-press" onClick={() => open("templates")}>
      <RectangleStackIcon className="h-5 w-5 shrink-0" aria-hidden />{l.templates}
    </button>
  );
  return <main className={empty ? "app-page nt-board" : "app-page nt-board !pb-0"}>
    <PageHeader title={label.name} backLabel={t("commonBackToChat")} action={
      <div className="flex shrink-0 items-center gap-2">
        <button aria-label={l.search} aria-expanded={search} className="tool-icon-button native-press"
          onClick={() => { toggleSearch(!search); setQuery(""); }}>
          <MagnifyingGlassIcon className="tool-icon" aria-hidden />
        </button>
        <button className="tool-icon-button native-press relative" aria-label={label.inbox+(unread ? " "+unread : "")}
          onClick={() => open("inbox")}>
          <BellIcon className="tool-icon" aria-hidden />
          {!!unread && <b className="nt-count">{unread}</b>}
        </button>
      </div>
    } />
    {search && <input type="search" autoFocus className="field mb-3" aria-label={l.search}
      placeholder={l.search} value={query} onChange={e => setQuery(e.target.value)} />}
    {!empty && <div className="nt-tabs">
      <div className="nt-segment">
        <button aria-pressed={!pendingOnly&&!completedOnly} onClick={()=>{setPending(false);setCompleted(false)}}>{l.all}</button>
        <button aria-pressed={pendingOnly} onClick={()=>{setPending(true);setCompleted(false)}}>{l.pending}</button>
        <button aria-pressed={completedOnly} onClick={()=>{setPending(false);setCompleted(true)}}>{label.completed}</button>
      </div>
      <button className="choice-button" aria-label={l.category} aria-haspopup="dialog" aria-pressed={filter!==null}
        onClick={()=>showCategories(true)}>{filter===null?l.category:categoryLabel(filter,l)||l.uncategorized}</button>
    </div>}
    {categoriesOpen&&<NoteSheet title={l.category} close={()=>showCategories(false)}>
      <div className="nt-segment nt-categories">
        {Array.from(labels).map(c=><button key={c} aria-pressed={filter===c}
          onClick={()=>{setFilter(c);showCategories(false)}}>{categoryLabel(c,l)}</button>)}
      </div>
      <div className="nt-row mt-3">
        <button className="choice-button" aria-pressed={filter===""} onClick={()=>{setFilter("");showCategories(false)}}>{l.uncategorized}</button>
        <button className="nt-inline ml-auto" onClick={()=>{setFilter(null);showCategories(false)}}>{l.all}</button>
      </div>
    </NoteSheet>}
    {!panel && !editor && errorView}
    {group(l.pending,pending)}
    {group(label.name,text)}
    {!!completed.length && <section className="nt-section"><h2 className="text-ink">{label.completed} <small className="meta-chip">{completed.length}</small></h2>
      <div className="nt-summaries">{completed.map(summary)}</div>
    </section>}
    {!!history.length && <details className="nt-section">
      <summary className="cursor-pointer py-3 font-semibold">{l.past} ({history.length})</summary>
      <div className="nt-summaries">{history.map(summary)}</div>
    </details>}
    {empty ? (
      <PageEmptyState title={l.emptyTitle} description={l.empty} icon={
        <span className="relative">
          <ClipboardDocumentListIcon className="h-8 w-8" />
          <svg className="absolute -right-1.5 -top-1 h-4 w-4 rounded-full bg-brand-50">
            <use href="/ui-icons/notes.svg#sprig" />
          </svg>
        </span>
      }>
        {newButton}
        {templatesButton}
      </PageEmptyState>
    ) : !pending.length && !text.length && !completed.length && !history.length && (
      <PageEmptyState title={l.missing} icon={<MagnifyingGlassIcon className="h-8 w-8" />}>
        <button className="btn-secondary" onClick={() => { resetFilters(); }}>
          {t("scheduleClearFilters")}
        </button>
      </PageEmptyState>
    )}
    {notice && <div className="nt-toast" role="status">{notice.text}
      {notice.undo && <button onClick={() => { act(notice.undo!); say(undefined); }}>{l.undo}</button>}</div>}
    {!empty && <footer className="nt-footer sticky bottom-0 mt-auto grid grid-cols-2 gap-2 bg-canvas">
      {templatesButton}
      {newButton}
    </footer>}
    {panel==="templates" && <NoteSheet title={l.templates} close={close}>
      <button className="btn-secondary w-full" onClick={() => begin(newDraft("template"))}><PlusIcon className="h-5 w-5" />{l.newTemplate}</button>
      {[...mine,...allTemplates].map(n => <div key={n.id || n.title} className="nt-row nt-template">
        <button className="nt-summary min-w-0 flex-1" onClick={() => begin(fromTemplate(n))}>
          <Art sticker={n.sticker} /><span className="min-w-0 flex-1">
            <strong>{n.title} · {n.items.length}</strong>
            <small className="truncate">{n.items.map(i => i.text).join("、")}</small>
          </span><b>{l.insert}</b>
        </button>
        {n.id && <button className="nt-tool" onClick={() => open("more",n.id)} aria-label={l.more+" · "+n.title}><EllipsisHorizontalIcon /></button>}
      </div>)}
    </NoteSheet>}
    {panel==="inbox" && <NoteSheet title={label.inbox} close={close}>
      {!!unread && <button className="nt-inline" disabled={busy} onClick={() => act({ action:"read",data:{} })}>{l.readAll}</button>}
      {errorView}
      <NoteTimeline board={board} memberId={me} members={members} open={id=>{backToInbox(true);open("view",id)}}/>
    </NoteSheet>}
    {panel && panel!=="inbox" && panel!=="templates" && <NoteSheet close={close}
      title={panel==="view" ? l.view : panel==="more" ? l.more : panel==="share" ? l.share : l.delete}>
      {errorView}
      {!current ? <p>{label.empty}</p> : <>
        {panel==="view" && <>
          {card(current,true)}
          {owner && <button className="nt-action" onClick={() => open("more",current.id)}><EllipsisHorizontalIcon />{l.more}</button>}
        </>}
        {owner && panel==="more" && <fieldset className="min-w-0" disabled={busy}>
          <h3>{current.title || current.body.slice(0,60) || (current.kind==="text" ? l.untitled : l.list)}</h3>
          <button className="nt-action" onClick={() => begin(current)}><PencilSquareIcon />{l.edit}</button>
          {current.kind!=="template" && <>
            <button className="nt-action" onClick={() => open("share",current.id)}><PaperAirplaneIcon />{l.share}</button>
            <button className="nt-action" onClick={() => act({ action:"save",data:{...current,pinned:!current.pinned} },close)}>
              <BookmarkIcon />{current.pinned ? l.unpin : l.pin}</button>
            <button className="nt-action" onClick={() => begin(privateCopy(current))}><DocumentDuplicateIcon />{l.duplicate}</button>
          </>}
          {current.kind==="list" && <button className="nt-action" onClick={() => begin(fromTemplate(current,"template"))}>
            <ClipboardDocumentListIcon />{l.saveTemplate}</button>}
          <button className="nt-action text-red-700" onClick={() => open("delete",current.id)}><TrashIcon />{l.delete}</button>
        </fieldset>}
        {owner && panel==="share" && (targets.length ? <>
          <h3>{current.title}</h3><p>{l.shareHint}</p>
          <p className="my-3 font-semibold">{targets.map(m => m.nickname).join("、")}</p>
          <button className="btn-primary w-full" disabled={busy} onClick={() =>
            act({ action:"share",data:{ id:current.id,revision:current.revision,targets:targets.map(m => m.id) } },
              () => { close(); say({text:l.shared}); })}>{l.share}</button>
        </> : <><p>{l.sharePrivate}</p><button className="nt-action" onClick={() => begin(current)}>{l.edit}</button></>)}
        {owner && panel==="delete" && <>
          <p>{l.confirmDelete}</p>
          <button className="btn-secondary mt-4 w-full text-red-700" disabled={busy} onClick={() =>
            act({action:"delete",data:{id:current.id,revision:current.revision}},close)}>{l.delete}</button>
        </>}
      </>}
    </NoteSheet>}
    {editor && <NoteEditor initial={editor} session={session} members={members} notes={notes} mixed={!!board.mixed_notes} close={() => edit(undefined)}
      save={async value => {
        await mutate({action:"save",data:value});
        edit(undefined);
        resetFilters();
        if (value.kind==="template") open("templates");
        else window.scrollTo(0,0);
      }} />}
  </main>;
}
