"use client";
import { useMemo, useRef, useState } from "react";
import {
  ArrowDownIcon, ArrowUpIcon, CheckIcon, ClipboardDocumentCheckIcon, EllipsisHorizontalIcon,
  MicrophoneIcon, NoSymbolIcon, PhotoIcon, PlusIcon, RectangleStackIcon, TrashIcon,
} from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import type { LocalSession } from "@/lib/authLocal";
import { assertMessageContext, captureMessageCacheContext } from "@/lib/messageCacheLifecycle";
import { useLanguage } from "../LanguageProvider";
import { categories, noteCopy, schedule } from "@/lib/notes/copy";
import type { NoteDraft, Sticker } from "@/lib/notes/model";
import { templates } from "@/lib/notes/templates";
import { appendAfter, checklistItem, composeDraft, editorBlocks, paragraph, templateItems, undoInsert, type EditorBlock } from "@/lib/notes/blocks";
import { uploadNoteFile } from "@/lib/notes/media";
import NoteSheet, { Art } from "./NoteSheet";
import NoteAttachment from "./NoteAttachment";
import NoteRecorder from "./NoteRecorder";

const stickers: Sticker[] = ["", "bag", "sprout", "trip", "cat", "berry", "book"];
const week = [1,2,3,4,5,6,7];

export default function NoteEditor({ initial, members, session, notes, mixed, close, save, assistant = false }: {
  initial: NoteDraft; members: FamilyMember[]; session: LocalSession; notes: NoteDraft[]; mixed: boolean; close: () => void;
  save: (value: NoteDraft) => Promise<void>; assistant?: boolean;
}) {
  const {language}=useLanguage();
  const l=noteCopy[language];
  const [draft,set]=useState(initial);
  const [rows,setRows]=useState(()=>editorBlocks(initial));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [discard,setDiscard]=useState(false);
  const [dirty,mark]=useState(false);
  const [specified,specify]=useState(!!initial.audience?.length);
  const [chooseDays,setChooseDays]=useState(![l.never,l.every,l.weekday].includes(schedule(initial.weekdays,l)));
  const [active,select]=useState<string>();
  const [menu,open]=useState<"templates"|"record"|"block">();
  const [added,remember]=useState<EditorBlock[]>();
  const [remove,requestRemoval]=useState(false);
  const fields=useRef<HTMLDivElement>(null);
  const picker=useRef<HTMLInputElement>(null);
  const saving=useRef(false);
  const uploaded=useRef(new WeakMap<Blob,string>());
  const [context]=useState(()=>captureMessageCacheContext(session));
  const choices=members.filter(m=>m.status==="active"&&m.id!==session.member_id);
  const template=draft.kind==="template";
  const hasList=!template&&rows.some(r=>r.type==="item");
  const scope=draft.audience===null?"all":specified?"some":"me";
  const index=rows.findIndex(r=>r.id===active);
  const selected=rows[index];
  const presets=useMemo(()=>templates(language),[language]);
  const own=notes.filter(n=>n.kind==="template");
  const custom=Array.from(new Set(notes.map(n=>n.category).filter(c=>c&&!categories.some(k=>k===c))));
  const itemCount=rows.filter(r=>r.type==="item").length;
  const mediaCount=rows.filter(r=>r.type==="image"||r.type==="audio").length;

  function update(changes:Partial<NoteDraft>){
    mark(true);set({...draft,...changes});setError("");
  }
  function replace(next:EditorBlock[]){
    mark(true);setRows(next);setError("");
  }
  function exit(){
    if(busy)return;
    if(dirty)setDiscard(true);
    else close();
  }
  function focus(id:string,edit:boolean){
    select(id);
    requestAnimationFrame(()=>{
      const row=Array.from(fields.current?.children??[]).find(e=>e.getAttribute("data-row")===id);
      if(edit)row?.querySelector<HTMLElement>("input,textarea")?.focus({preventScroll:true});
      row?.scrollIntoView({block:"nearest"});
    });
  }
  function add(next:EditorBlock[],anchor=active,fromTemplate=false){
    open(undefined);
    if(!next.length)return;
    if(rows.length+next.length>180||itemCount+next.filter(b=>b.type==="item").length>80||
       mediaCount+next.filter(b=>b.type==="image"||b.type==="audio").length>20){
      setError(l.capacity);return;
    }
    replace(appendAfter(rows,anchor,next));
    if(fromTemplate)remember(next);
    focus(next[0].id,!fromTemplate);
  }
  function move(delta:number){
    const next=rows.slice();
    next.splice(index+delta,0,...next.splice(index,1));
    replace(next);open(undefined);focus(selected.id,false);
  }
  async function images(files: File[]){
    if(!files.length||busy)return;
    if(files.length+mediaCount>20||files.length+rows.length>180){setError(l.capacity);return}
    setBusy(true);
    try{
      const {prepareChatImage}=await import("@/lib/imageCompression");
      const photos: EditorBlock[]=[];
      for(const file of files){
        const pending=await prepareChatImage(file);
        assertMessageContext(context);
        photos.push({type:"image",id:crypto.randomUUID(),pending,file:""});
      }
      add(photos);
    }catch{setError(l.tooLarge)}
    finally{setBusy(false)}
  }
  async function submit(){
    if(saving.current||busy)return;
    const useful=rows.filter(r=>!("text" in r)||r.text.trim());
    if(!mixed&&!template&&(useful.some(r=>r.type==="image"||r.type==="audio"||r.type==="text"&&r.style&&r.style!=="plain")||
        (useful.length>1&&useful.some(r=>r.type==="text"))))return setError(l.upgrading);
    const checklist=useful.some(r=>r.type==="item");
    const body=useful.flatMap(r=>r.type==="text"?[r.text]:[]).join("\n");
    if(!mixed&&draft.id&&!template&&checklist!==(draft.kind==="list"))return setError(l.upgrading);
    if(body.length>5000||useful.length>180||itemCount>80||mediaCount>20)return setError(l.capacity);
    if((!useful.length&&!draft.title.trim())||(template&&(!draft.title.trim()||!checklist))||
       (checklist&&chooseDays&&!draft.weekdays.length))return setError(l.invalid);
    if(scope==="some"&&(!draft.audience?.length||draft.audience.some(id=>!choices.some(m=>m.id===id))))return setError(l.unknown);
    saving.current=true;setBusy(true);
    try{
      assertMessageContext(context);
      const value=await composeDraft(draft,useful,async file=>{
        assertMessageContext(context);
        const known=uploaded.current.get(file);
        if(known)return known;
        const name=await uploadNoteFile(session,file);
        uploaded.current.set(file,name);
        return name;
      });
      assertMessageContext(context);
      await save(value);
    }catch(e){
      setError((e as Error)?.message?.startsWith("note_")?l.denied:l.error);
    }finally{saving.current=false;setBusy(false)}
  }
  const footer=!template&&<div className="nt-tools">
    {added&&<div className="nt-inserted" role="status">{l.inserted}
      <button className="nt-inline" disabled={busy} onClick={()=>{
        replace(undoInsert(rows,added));remember(undefined);select(undefined);
      }}>{l.undo}</button>
    </div>}
    <fieldset className="nt-toolbar" disabled={busy}>
      <button onClick={()=>add([paragraph()])}><b aria-hidden>Aa</b>{l.text}</button>
      <button onClick={()=>add([checklistItem()])}><ClipboardDocumentCheckIcon aria-hidden/>{l.list}</button>
      <button disabled={!mixed} onClick={()=>picker.current?.click()}><PhotoIcon aria-hidden/>{l.image}</button>
      <button disabled={!mixed} onClick={()=>{if(mediaCount>=20||rows.length>=180)setError(l.capacity);else open("record")}}><MicrophoneIcon aria-hidden/>{l.sound}</button>
      <button onClick={()=>open("templates")}><RectangleStackIcon aria-hidden/>{l.templateTool}</button>
      <input hidden ref={picker} type="file" multiple accept="image/*" aria-label={l.image}
        onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";void images(files)}}/>
    </fieldset>
  </div>;
  let itemIndex=0;
  return <NoteSheet title={assistant?l.assistant:template?l.newTemplate:draft.id?l.edit:l.new} close={exit} footer={footer}
    action={<button className="btn-primary px-4" disabled={busy} onClick={submit}>{l.save}</button>}>
    {!mixed&&!template&&<p className="nt-hint">{l.upgrading}</p>}
    {assistant&&<p className="nt-hint">{l.preview}</p>}
    {error&&<p role="alert" className="nt-error">{error}</p>}
    <fieldset disabled={busy} className="min-w-0 space-y-4 pb-1">
      <div className="nt-paper nt-edit" data-color={draft.color}>
        <input aria-label={template?l.templateTitle:l.title} placeholder={template?l.templateTitle:l.title}
          className="nt-title" maxLength={100} value={draft.title} onFocus={()=>select(undefined)}
          onChange={e=>update({title:e.target.value})}/>
        <div ref={fields}>
          {rows.map((row,i)=>{
            const itemLabel=row.type==="item"?l.item+" "+(++itemIndex):"";
            return <div className="nt-field nt-block" data-row={row.id} data-active={active===row.id}
              key={row.id} onFocus={()=>select(row.id)} onPointerDown={()=>select(row.id)}>
              {row.type==="text"?<textarea aria-label={l.body} rows={rows.length===1?5:Math.min(8,row.text.split("\n").length)} data-style={row.style}
                placeholder={l.body} maxLength={5000} value={row.text}
                onChange={e=>replace(rows.map(b=>b===row?{...row,text:e.target.value}:b))}/>:
               row.type==="item"?<>
                <span aria-hidden className="nt-box">{row.by&&<CheckIcon className="h-5 w-5"/>}</span>
                <input value={row.text} aria-label={itemLabel} placeholder={itemLabel} maxLength={240} enterKeyHint="next"
                  onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==="Enter"){
                    e.preventDefault();add([row.text.trim()||template?checklistItem():paragraph()],row.id);
                  }}}
                  onChange={e=>replace(rows.map(b=>b===row?{type:"item",id:row.id,text:e.target.value}:b))}/>
               </>:<NoteAttachment media={row} noteId={initial.id??initial.sourceNoteId} session={session}/>}
              <button aria-label={l.more+" "+(i+1)} className="nt-tool"
                onClick={()=>{select(row.id);open("block")}}><EllipsisHorizontalIcon/></button>
            </div>;
          })}
        </div>
        {(template||hasList)&&<button className="nt-inline" disabled={itemCount>=80}
          onClick={()=>add([checklistItem()],rows.at(-1)?.id)}><PlusIcon/>{l.add}</button>}
        {draft.sticker&&<Art sticker={draft.sticker}/>}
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
        {hasList && scope!=="me" && <>
          <p className="nt-hint">{l.selectHint}</p>
          <label className="nt-inline"><input type="checkbox" checked={draft.notify}
            onChange={e => update({ notify:e.target.checked })} />{l.reminder}</label>
        </>}
      </section>}
      {hasList && <section>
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
      <details><summary className="nt-inline cursor-pointer">{l.currentSettings}</summary>
      <div className="nt-picker" role="group" aria-label={l.color}>
        {l.colors.split(" ").map((s,i) => <button key={s} aria-label={s} aria-pressed={draft.color===i}
          onClick={() => update({ color:i })}><span data-color={i}>{draft.color===i && "✓"}</span></button>)}
      </div>
      <div className="nt-picker" role="group" aria-label={l.sticker}>
        {stickers.map((s,i) => <button key={s} aria-label={l.stickers.split(" ")[i]} aria-pressed={draft.sticker===s}
          onClick={() => update({ sticker:s })}>{s ? <Art sticker={s} /> : <NoSymbolIcon />}</button>)}
      </div>
      </details>
      <section>
        <h3>{l.category}</h3>
        <div className="nt-segment nt-categories">
          {categories.map(c=><button key={c} aria-pressed={draft.category===c}
            onClick={()=>update({category:draft.category===c?"":c})}>{l[c]}</button>)}
        </div>
        {!!custom.length&&<div className="nt-members">{custom.map(c=><button key={c} className="choice-button"
          aria-pressed={draft.category===c} onClick={()=>update({category:draft.category===c?"":c})}>{c}</button>)}</div>}
        <label className="mt-3 block text-sm font-semibold">{l.custom}
          <input className="field mt-2" maxLength={16} placeholder={l.custom}
            value={categories.some(k=>k===draft.category)?"":draft.category} onChange={e=>update({category:e.target.value})}/>
        </label>
      </section>
    </fieldset>
    {menu==="record"&&<NoteRecorder close={()=>open(undefined)}
      insert={({blob,seconds})=>add([{type:"audio",file:"",pending:blob,seconds,id:crypto.randomUUID()}])}/>}
    {menu==="templates"&&<NoteSheet title={l.appendTemplate} close={()=>open(undefined)}>
      <p className="nt-hint">{selected?l.insertHere:l.insertEnd}</p>
      {[...own,...presets].map(n=><button key={n.id||n.title} className="nt-summary"
        onClick={()=>add(templateItems(n),active,true)}>
        <Art sticker={n.sticker}/><span className="min-w-0 flex-1"><strong>{n.title} · {n.items.length}</strong>
          <small className="truncate">{n.items.map(r=>r.text).join("、")}</small></span><b>{l.insertItems}</b>
      </button>)}
    </NoteSheet>}
    {menu==="block"&&selected&&<NoteSheet title={l.more} close={()=>open(undefined)}>
      {selected.type==="text"&&<div className="nt-segment">{(["plain","heading","bold"] as const).map(style=>
        <button key={style} aria-pressed={(selected.style??"plain")===style} onClick={()=>{
          replace(rows.map(b=>b===selected?{...selected,style}:b));open(undefined);
        }}>{style==="plain"?l.paragraph:l[style]}</button>)}</div>}
      {index>0&&<button className="nt-action" onClick={()=>move(-1)}><ArrowUpIcon/>{l.up}</button>}
      {index<rows.length-1&&<button className="nt-action" onClick={()=>move(1)}><ArrowDownIcon/>{l.down}</button>}
      <button className="nt-action text-red-700" onClick={()=>requestRemoval(true)}><TrashIcon/>{l.remove}</button>
      {remove&&<NoteSheet title={l.remove} close={()=>requestRemoval(false)}>
        <div className="nt-row"><button className="btn-secondary flex-1" onClick={()=>requestRemoval(false)}>{l.cancel}</button>
          <button className="btn-primary flex-1" onClick={()=>{
            replace(rows.length===1?[template?checklistItem():paragraph()]:rows.filter(b=>b!==selected));
            requestRemoval(false);select(undefined);open(undefined);
          }}>{l.remove}</button></div>
      </NoteSheet>}
    </NoteSheet>}
    {discard&&<NoteSheet title={l.discard} close={()=>setDiscard(false)}>
      <div className="flex gap-3"><button className="btn-secondary flex-1" onClick={()=>setDiscard(false)}>{l.cancel}</button>
        <button className="btn-primary flex-1" onClick={close}>{l.discard}</button></div>
    </NoteSheet>}
  </NoteSheet>;
}
