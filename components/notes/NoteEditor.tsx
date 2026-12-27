"use client";
import { useRef, useState } from "react";
import { MinusCircleIcon, PlusIcon, NoSymbolIcon } from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import { useLanguage } from "../LanguageProvider";
import { categories, noteCopy, schedule } from "@/lib/notes/copy";
import { newDraft, newRow, type NoteDraft, type Sticker } from "@/lib/notes/model";
import NoteSheet, { Art } from "./NoteSheet";

const stickers: Sticker[] = ["", "bag", "sprout", "trip", "cat", "berry", "book"];
const week = [1,2,3,4,5,6,7];

export default function NoteEditor({ initial, members, author, close, save, assistant = false }: {
  initial: NoteDraft; members: FamilyMember[]; author: string; close: () => void;
  save: (value: NoteDraft) => Promise<void>; assistant?: boolean;
}) {
  const { language } = useLanguage();
  const l = noteCopy[language];
  const [draft, set] = useState(initial);
  const [other, setOther] = useState<NoteDraft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const [specified, specify] = useState(!!initial.audience?.length);
  const [chooseDays, setChooseDays] = useState(
    ![l.never,l.every,l.weekday].includes(schedule(initial.weekdays, l)));
  const timer = useRef(false);
  const fields = useRef<HTMLDivElement>(null);
  const choices = members.filter(m => m.status === "active" && m.id !== author);
  const template = draft.kind === "template";
  const scope = draft.audience === null ? "all" : specified ? "some" : "me";
  function update(changes: Partial<NoteDraft>) {
    set(prev => ({ ...prev, ...changes }));
    setError("");
  }
  function switchKind(kind: "text" | "list") {
    if (kind === draft.kind) return;
    setOther(draft);
    const next = other ?? newDraft(kind);
    // Switching forms must never widen the visibility of an existing draft.
    set(next);
    specify(!!next.audience?.length);
    setError("");
    setChooseDays(![l.never,l.every,l.weekday].includes(schedule(next.weekdays, l)));
  }
  const exit = () => {
    if (busy) return;
    if (JSON.stringify(draft) !== JSON.stringify(initial) || other?.body || other?.title || other?.items.some(r => r.text.trim())) setDiscard(true);
    else close();
  };
  async function submit() {
    if (timer.current) return;
    const clean = draft.items.filter(i => i.text.trim());
    if ((template && !draft.title.trim()) ||
        (draft.kind === "text" ? !draft.title.trim() && !draft.body.trim() : !clean.length) ||
        (draft.kind === "list" && chooseDays && !draft.weekdays.length)) return setError(l.invalid);
    if (scope === "some" && (!draft.audience?.length || draft.audience.some(id => !choices.some(m => m.id === id)))) return setError(l.unknown);
    timer.current = true;
    setBusy(true);
    try {
      await save({ ...draft, items: clean });
    } catch (e) {
      setError((e as Error)?.message?.startsWith("note_") ? l.denied : l.error);
    } finally {
      timer.current = false;
      setBusy(false);
    }
  }
  function add(index: number) {
    if (draft.items.length >= 80) return;
    const items = draft.items.slice();
    items.splice(index, 0, newRow());
    update({ items });
    requestAnimationFrame(() => fields.current?.querySelectorAll("input")[index]?.focus());
  }
  return <NoteSheet title={assistant ? l.assistant : template ? l.newTemplate : draft.id ? l.edit : l.new} close={exit}
    action={<button className="btn-primary px-4" disabled={busy} onClick={submit}>{l.save}</button>}>
    {assistant && <p className="nt-hint">{l.preview}</p>}
    {error && <p role="alert" className="nt-error">{error}</p>}
    <fieldset disabled={busy} className="min-w-0 space-y-4 pb-1">
      {!draft.id && !template && !assistant && <div className="nt-segment">
        {(["text","list"] as const).map(k => <button key={k} aria-pressed={draft.kind === k}
          onClick={() => switchKind(k)}>{l[k]}</button>)}
      </div>}
      <div className="nt-paper nt-edit" data-color={draft.color}>
        <input aria-label={template ? l.templateTitle : l.title} placeholder={template ? l.templateTitle : l.title}
          className="nt-title" maxLength={100} value={draft.title} onChange={e => update({ title: e.target.value })} />
        {draft.kind === "text" ?
          <textarea rows={4} maxLength={5000} value={draft.body} aria-label={l.body} placeholder={l.body}
            onChange={e => update({ body: e.target.value })} /> :
          <div ref={fields}>
            {draft.items.map((row,i) => <div className="nt-field" key={row.id}>
              <span aria-hidden="true" className="nt-box">{row.by ? "✓" : ""}</span>
              <input value={row.text} aria-label={l.item+" "+(i+1)} placeholder={l.item+" "+(i+1)} maxLength={240}
                enterKeyHint="next" onKeyDown={e => {
                  if (!e.nativeEvent.isComposing && e.key === "Enter" && row.text.trim()) { e.preventDefault(); add(i+1); }
                }}
                onChange={e => update({ items: draft.items.map(r => r !== row ? r : { id: row.id, text: e.target.value }) })} />
              <button className="nt-tool" aria-label={l.remove+" "+(i+1)}
                onClick={() => update({ items: draft.items.length === 1 ? [newRow()] : draft.items.filter(r => r !== row) })}>
                <MinusCircleIcon />
              </button>
            </div>)}
            <button className="nt-inline" disabled={draft.items.length >= 80} onClick={() => add(draft.items.length)}><PlusIcon />{l.add}</button>
          </div>}
        {draft.sticker && <Art sticker={draft.sticker} />}
      </div>
      <div className="nt-picker" role="group" aria-label={l.color}>
        {l.colors.split(" ").map((s,i) => <button key={s} aria-label={s} aria-pressed={draft.color===i}
          onClick={() => update({ color:i })}><span data-color={i}>{draft.color===i && "✓"}</span></button>)}
      </div>
      <div className="nt-picker" role="group" aria-label={l.sticker}>
        {stickers.map((s,i) => <button key={s} aria-label={l.stickers.split(" ")[i]} aria-pressed={draft.sticker===s}
          onClick={() => update({ sticker:s })}>{s ? <Art sticker={s} /> : <NoSymbolIcon />}</button>)}
      </div>
      {!template && <section>
        <h3>{l.scope}</h3>
        <div className="nt-segment">
          <button aria-pressed={scope==="me"} onClick={() => { specify(false); update({ audience:[] }); }}>{l.private}</button>
          <button aria-pressed={scope==="some"} onClick={() => { specify(true); update({ audience:draft.audience ?? [] }); }}>{l.selected}</button>
          <button aria-pressed={scope==="all"} onClick={() => { specify(false); update({ audience:null }); }}>{l.everyone}</button>
        </div>
        {scope==="some" && <div className="nt-members">{choices.map(m => {
          const ids = draft.audience ?? [];
          return <label key={m.id}><input type="checkbox" checked={ids.includes(m.id)}
            onChange={e => update({ audience:e.target.checked ? [...ids,m.id] : ids.filter(i => i!==m.id) })} />{m.nickname}</label>;
        })}</div>}
        {draft.kind==="list" && scope!=="me" && <>
          <p className="nt-hint">{l.selectHint}</p>
          <label className="nt-inline"><input type="checkbox" checked={draft.notify}
            onChange={e => update({ notify:e.target.checked })} />{l.reminder}</label>
        </>}
      </section>}
      {draft.kind==="list" && <section>
        <h3>{l.repeat}</h3>
        <div className="nt-segment">
          {[l.never, l.every, l.weekday, l.choose].map((choice,i) => <button key={choice}
            aria-pressed={choice === (chooseDays ? l.choose : schedule(draft.weekdays,l))}
            onClick={() => { setChooseDays(i===3); update({ weekdays:i===3 ? draft.weekdays : week.slice(0,[0,7,5][i]) }); }}>
            {choice}</button>)}
        </div>
        {chooseDays && <div className="nt-members">{week.map(day => <label key={day}>
          <input type="checkbox" checked={draft.weekdays.includes(day)} onChange={e =>
            update({ weekdays:e.target.checked ? [...draft.weekdays,day].sort() : draft.weekdays.filter(d => d!==day) })} />
          {l.days.split(" ")[day-1]}</label>)}</div>}
      </section>}
      <label className="block font-semibold">{l.category}
        <input className="field mt-2" maxLength={16} placeholder={l.custom}
          value={categories.some(k => k===draft.category) ? "" : draft.category} onChange={e => update({ category:e.target.value })} />
      </label>
      <div className="nt-segment">{categories.map(c => <button key={c} aria-pressed={draft.category===c}
        onClick={() => update({ category:draft.category===c ? "" : c })}>{l[c]}</button>)}</div>
    </fieldset>
    {discard && <NoteSheet title={l.discard} close={() => setDiscard(false)}>
      <div className="flex gap-3"><button className="btn-secondary flex-1" onClick={() => setDiscard(false)}>{l.cancel}</button>
        <button className="btn-primary flex-1" onClick={close}>{l.discard}</button></div>
    </NoteSheet>}
  </NoteSheet>;
}
