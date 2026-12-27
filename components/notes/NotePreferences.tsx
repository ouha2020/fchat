"use client";

import { useState } from "react";
import { CheckIcon, NoSymbolIcon } from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import type { NoteDraft, Sticker } from "@/lib/notes/model";
import { categories, noteCopy, schedule } from "@/lib/notes/copy";
import { useLanguage } from "../LanguageProvider";
import NoteSheet, { Art } from "./NoteSheet";

export type Preference = "appearance" | "category" | "scope" | "repeat";
const stickers: Sticker[] = ["", "bag", "sprout", "trip", "cat", "berry", "book"];
const week = [1,2,3,4,5,6,7];

// Keep temporary choices in this sheet. Closing it must never widen the audience.
export default function NotePreferences({ mode, draft, members, notes, hasList, close, apply }: {
  mode: Preference;
  draft: NoteDraft;
  members: FamilyMember[];
  notes: NoteDraft[];
  hasList: boolean;
  close: () => void;
  apply: (changes: Partial<NoteDraft>) => void;
}) {
  const { language, t } = useLanguage();
  const l = noteCopy[language];
  const [category, setCategory] = useState(draft.category);
  const [color, setColor] = useState(draft.color);
  const [sticker, setSticker] = useState(draft.sticker);
  const [scope, setScope] = useState(draft.audience === null ? "all" : draft.audience.length ? "some" : "me");
  const [selected, setSelected] = useState(draft.audience ?? []);
  const [notify, setNotify] = useState(draft.notify);
  const [days, setDays] = useState(draft.weekdays);
  const [chooseDays, setChooseDays] = useState(![l.never,l.every,l.weekday].includes(schedule(days,l)));
  const custom = [...new Set(notes.map(n => n.category).filter(c => c && !categories.some(k => k === c)))];
  const title = mode === "appearance" ? l.currentSettings : l[mode];
  const invalid = (mode === "scope" && scope === "some" && !selected.length) ||
    (mode === "repeat" && chooseDays && !days.length);

  function confirm() {
    if (invalid) return;
    switch (mode) {
      case "category": apply({ category:category.trim() }); break;
      case "appearance": apply({ color, sticker }); break;
      case "scope": apply({ audience:scope === "all" ? null : scope === "some" ? selected : [], notify }); break;
      case "repeat": apply({ weekdays:days }); break;
    }
    close();
  }

  return <NoteSheet title={title} close={close}
    action={<button className="btn-primary px-4" disabled={invalid} onClick={confirm}>{t("commonConfirm")}</button>}>
    {mode === "category" && <>
      <div className="nt-segment nt-categories" role="group" aria-label={l.category}>
        {categories.map(c => <button key={c} aria-pressed={category === c}
          onClick={() => setCategory(category === c ? "" : c)}>{l[c]}</button>)}
      </div>
      <label className="mt-4 block font-semibold" htmlFor="note-category">{l.custom}</label>
      {!!custom.length && <div className="nt-members mt-2">{custom.map(c => <button key={c}
        className="choice-button" aria-pressed={category === c}
        onClick={() => setCategory(category === c ? "" : c)}>{c}</button>)}</div>}
      <input id="note-category" className="field mt-2" maxLength={16} placeholder={l.categoryName}
        value={categories.some(k => k === category) ? "" : category}
        onChange={e => setCategory(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) confirm(); }} />
    </>}
    {mode === "appearance" && <>
      <h3>{l.color}</h3>
      <div className="nt-picker" role="group" aria-label={l.color}>
        {l.colors.split(" ").map((name,i) => <button key={name} aria-label={name} aria-pressed={color === i}
          onClick={() => setColor(i)}><span data-color={i}>{color === i && <CheckIcon aria-hidden />}</span></button>)}
      </div>
      <h3 className="mt-5">{l.sticker}</h3>
      <div className="nt-picker nt-stickers" role="group" aria-label={l.sticker}>
        {stickers.map((s,i) => <button key={s} aria-label={l.stickers.split(" ")[i]} aria-pressed={sticker === s}
          onClick={() => setSticker(s)}>{s ? <Art sticker={s} /> : <NoSymbolIcon aria-hidden />}</button>)}
      </div>
    </>}
    {mode === "scope" && <>
      <div className="nt-segment" role="group" aria-label={l.scope}>
        <button aria-pressed={scope === "me"} onClick={() => setScope("me")}>{l.private}</button>
        <button aria-pressed={scope === "some"} onClick={() => setScope("some")}>{l.selected}</button>
        <button aria-pressed={scope === "all"} onClick={() => setScope("all")}>{l.everyone}</button>
      </div>
      {scope === "some" && <div className="nt-members mt-2">{members.length ? members.map(m =>
        <label key={m.id}><input type="checkbox" checked={selected.includes(m.id)}
          onChange={e => setSelected(e.target.checked ? [...selected,m.id] : selected.filter(id => id !== m.id))} />
          {m.nickname}</label>) : <p className="nt-hint">{l.noOthers}</p>}</div>}
      {hasList && scope !== "me" && <>
        <p className="nt-hint">{l.selectHint}</p>
        <label className="nt-inline mt-2"><input type="checkbox" checked={notify}
          onChange={e => setNotify(e.target.checked)} />{l.reminder}</label>
      </>}
    </>}
    {mode === "repeat" && <>
      <div className="nt-segment" role="group" aria-label={l.repeat}>
        {[l.never,l.every,l.weekday,l.choose].map((choice,i) => <button key={choice}
          aria-pressed={choice === (chooseDays ? l.choose : schedule(days,l))}
          onClick={() => { setChooseDays(i === 3); if (i !== 3) setDays(week.slice(0,[0,7,5][i])); }}>
          {choice}</button>)}
      </div>
      {chooseDays && <div className="nt-members mt-3">{week.map(day => <label key={day}>
        <input type="checkbox" checked={days.includes(day)} onChange={e =>
          setDays(e.target.checked ? [...days,day].sort() : days.filter(d => d !== day))} />
        {l.days.split(" ")[day-1]}</label>)}</div>}
    </>}
  </NoteSheet>;
}
