"use client";
import FamilyHeader, { usePageSearch } from "@/components/ui/FamilyHeader";
import FamilyDock from "@/components/ui/FamilyDock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefreshNotes } from "@/lib/notes/useNoteBoard";
import { useNoteOpen } from "@/lib/notes/useNoteOpen";
import { useNoteTicks, type TickCompletion } from "@/lib/notes/useNoteTicks";
import { useNoteItem } from "@/lib/notes/useNotePages";
import NoteHistory from "./NoteHistory";
import {
  InboxIcon, BookmarkIcon, ChevronRightIcon, ClipboardDocumentListIcon, DocumentDuplicateIcon,
  EllipsisHorizontalIcon, MagnifyingGlassIcon, PaperAirplaneIcon, PencilSquareIcon, PlusIcon,
  RectangleStackIcon, TrashIcon, CheckCircleIcon, XMarkIcon,
} from "@heroicons/react/24/outline";
import type { LocalSession } from "@/lib/authLocal";
import type { FamilyMember } from "@/types/member";
import { done, fromTemplate, newDraft, noteUnreadCount, readers, type Note, type NoteDraft, type NoteBoard, type NoteChange } from "@/lib/notes/model";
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
import { NoteDetailFiles } from "./NoteAttachment";

type Panel = "templates" | "more" | "share" | "view" | "delete" | "inbox";
export default function NotesBoard({ session, members, board, refresh, offline }: {
  session: LocalSession; members: FamilyMember[]; board: NoteBoard; refresh: RefreshNotes; offline: boolean;
}) {
  const { language, t } = useLanguage();
  const l = noteCopy[language], label = noteLabel[language];
  const me = session.member_id;
  const { params, destination, confirmOpen, clearUrl } = useNoteOpen(session);
  const [selected, select] = useState(params.get("item"));
  const [panel, show] = useState<Panel | null>(params.has("item") ? "view" : params.has("inbox") ? "inbox" : null);
  const [editor, edit] = useState<NoteDraft>();
  const search = usePageSearch(offline);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string|null>(null);
  const [categoriesOpen,showCategories] = useState(false);
  const [completedOnly,setCompleted] = useState(false);
  const [returnToInbox,backToInbox] = useState(false);
  const [pendingOnly, setPending] = useState(params.has("pending"));
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [notice, say] = useState<{ text: string; undo?: TickCompletion["undo"] }>();
  const { notes } = board;
  const detail = useNoteItem(session, board, offline ? null : selected);
  const current = detail.note;
  const unread = noteUnreadCount(board);
  const tickDone = useCallback(({ total, notify, undo }: TickCompletion) => {
    say({ text: (notify ? l.notified : label.completed) + " · " + total + "/" + total, undo });
  }, [l.notified, label.completed]);
  const conflict = useCallback(() => setError(l.changedItem), [l.changedItem]);
  const { pending: pendingTicks, tick, undo, retry, failed } = useNoteTicks(session, notes, refresh, tickDone, conflict);
  const allTemplates = useMemo(() => templates(language), [language]);
  const mine = notes.filter(n => n.kind === "template");
  const labels = new Set<string>([...categories,...(board.history_categories ?? []),...notes.map(n => n.category).filter(Boolean)]);
  const term = query.trim().toLowerCase();
  const rows = notes.filter(n => n.kind !== "template" && (filter===null || n.category===filter)
    && (!term || [n.title,n.body,categoryLabel(n.category,l),...n.items.map(r => r.text)].join(" ").toLowerCase().includes(term)));
  const active = rows.filter(n => !n.archived);
  const pending = completedOnly ? [] : active.filter(n => n.kind==="list" && !done(n));
  const text = pendingOnly || completedOnly ? [] : active.filter(n => n.kind==="text");
  const completed = pendingOnly ? [] : active.filter(done);
  const history = rows.filter(n => n.archived).sort((a,b) => b.day.localeCompare(a.day));
  const historyCount = pendingOnly || completedOnly ? 0 : board.history_count ?? history.length;
  const readId = panel === "view" && detail.unread ? current?.id : undefined;
  const reading = useRef(new Map<string, LocalSession>());
  useEffect(() => {
    const requests = reading.current;
    if (!readId || requests.get(readId) === session) return;
    requests.set(readId, session);
    void changeNote(session, { action:"read", data:{ id:readId } }).then(refresh)
      .catch(() => undefined).finally(() => {
        if (requests.get(readId) === session) requests.delete(readId);
      });
  }, [session, readId, refresh]);

  useEffect(() => {
    if (!destination || editor || busy || offline) return;
    let active = true;
    void refresh().then(fresh => {
      if (!active || !fresh) return;
      select(destination.item);
      show(destination.item ? "view" : destination.inbox ? "inbox" : null);
      setPending(!!destination.pending);
      setCompleted(false);
      backToInbox(false);
      showCategories(false);
      setError("");
      say(undefined);
      confirmOpen(destination);
    });
    return () => { active = false; };
  }, [refresh, destination, editor, busy, offline, confirmOpen]);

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
    if (!next && (params.has("item") || params.has("inbox"))) clearUrl();
  }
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
  function card(n: Note, detail = false) {
    return <NoteCard key={n.id} note={n} members={members} session={session} busy={busy} detail={detail} pending={pendingTicks.get(n.id)}
      open={() => open("view",n.id)} more={!detail && !pendingTicks.has(n.id) && n.author_id===me ? () => open("more",n.id) : undefined}
      tick={n.archived ? undefined : row => { say(undefined); setError(""); tick(n,row); }} />;
  }
  const errorView = <>
    {error && <p role="alert" className="nt-error">{error}</p>}
    {!!failed && <div role="alert" className="nt-error flex flex-wrap items-center justify-between gap-2">
      {l.retryTicks.replace("{count}", String(failed))}
      <button className="btn-secondary" onClick={retry}>{l.retry}</button>
    </div>}
  </>;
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
  const owner = current && !pendingTicks.has(current.id) && current.author_id===me && !current.archived;
  const close = () => { if (!busy) open(panel==="view" && returnToInbox?"inbox":null); };
  function closeSearch() { search.close(); setQuery(""); }
  function resetFilters(){setPending(false);setCompleted(false);setFilter(null);setQuery("")}
  const empty = !historyCount && !notes.some(n => n.kind !== "template") && !pendingOnly && !completedOnly && filter===null && !query.trim();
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
  return <main className="app-page nt-board">
    <FamilyHeader source="notes" session={session} members={members} pageSearch={search.menu} noteUnread={unread} onRefresh={() => void refresh()} />
    {offline ? <section className="section-card text-center">
      <p role="alert">{l.error}</p>
      <button className="btn-secondary mt-3" onClick={() => { void refresh().then(fresh => { if (fresh) retry(); }); }}>{l.retry}</button>
    </section> : <>
    <PageHeader title={label.name} action={
      <button type="button" className="tool-icon-button native-press relative" aria-label={label.inbox+(unread ? " "+unread : "")}
        onClick={() => open("inbox")}>
        <InboxIcon className="tool-icon" aria-hidden />
        {!!unread && <b className="nt-count">{unread}</b>}
      </button>
    } />
    {search.open && <div className="mb-3 flex items-center gap-2">
      <input type="search" ref={search.inputRef} className="field min-w-0 flex-1" aria-label={l.search}
        placeholder={l.search} value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            closeSearch();
          }
        }} />
      <button type="button" className="tool-icon-button native-press" onClick={closeSearch} aria-label={t("commonCloseSearch")}>
        <XMarkIcon className="tool-icon" aria-hidden />
      </button>
    </div>}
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
    {!!historyCount && <NoteHistory session={session} count={historyCount} nonce={board.nonce}
      legacy={history} search={term} category={filter} open={id => open("view",id)} />}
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
    ) : !pending.length && !text.length && !completed.length && !historyCount && (
      <PageEmptyState title={l.missing} icon={<MagnifyingGlassIcon className="h-8 w-8" />}>
        <button className="btn-secondary" onClick={() => { resetFilters(); }}>
          {t("scheduleClearFilters")}
        </button>
      </PageEmptyState>
    )}
    {notice && <div className="nt-toast" role="status">{notice.text}
      {notice.undo && <button onClick={() => {
        say(undefined);
        setError("");
        undo(notice.undo!);
      }}>{l.undo}</button>}</div>}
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
      <NoteTimeline board={board} session={session} members={members} open={id=>{backToInbox(true);open("view",id)}}/>
    </NoteSheet>}
    {panel && panel!=="inbox" && panel!=="templates" && <NoteSheet close={close}
      title={panel==="view" ? l.view : panel==="more" ? l.more : panel==="share" ? l.share : l.delete}>
      {errorView}
      <NoteDetailFiles session={session} noteId={panel==="view" && (detail.loading || current?.archived) ? selected : null}>
      {detail.loading ? <p role="status">{t("commonLoading")}</p>
        : detail.failed ? <button className="btn-secondary" onClick={detail.retry}>{l.retry}</button>
        : !current ? <p>{label.empty}</p> : <>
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
      </NoteDetailFiles>
    </NoteSheet>}
    </>}
    <FamilyDock current="/notes" session={session} />
    {editor && <NoteEditor initial={editor} pendingOpen={!!destination} retrySync={offline ? () => { void refresh(); } : undefined} session={session} members={members} board={board} close={() => edit(undefined)}
      save={async value => {
        await mutate({action:"save",data:value});
        edit(undefined);
        resetFilters();
        if (value.kind==="template") open("templates");
        else window.scrollTo(0,0);
      }} />}
  </main>;
}
