"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownIcon, ArrowUpIcon, CheckIcon, ClipboardDocumentCheckIcon, EllipsisHorizontalIcon,
  ArrowPathIcon, ChevronDownIcon, LockClosedIcon, MicrophoneIcon, PhotoIcon, PlusIcon,
  RectangleStackIcon, SwatchIcon, TagIcon, TrashIcon, UsersIcon,
} from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import type { LocalSession } from "@/lib/authLocal";
import { assertMessageContext, captureMessageCacheContext } from "@/lib/messageCacheLifecycle";
import { useLanguage } from "../LanguageProvider";
import { categoryLabel, noteCopy, schedule } from "@/lib/notes/copy";
import type { NoteBoard, NoteDraft } from "@/lib/notes/model";
import { useNoteItem } from "@/lib/notes/useNotePages";
import { useToast } from "../Toast";
import { templates } from "@/lib/notes/templates";
import { appendAfter, checklistItem, composeDraft, editorBlocks, paragraph, privateCopy, templateItems, undoInsert, type EditorBlock } from "@/lib/notes/blocks";
import { uploadNoteFile } from "@/lib/notes/media";
import NoteSheet, { Art } from "./NoteSheet";
import NoteAttachment from "./NoteAttachment";
import NoteRecorder from "./NoteRecorder";
import NotePreferences, { type Preference } from "./NotePreferences";

type EditorProps = {
  initial: NoteDraft; members: FamilyMember[]; session: LocalSession; board: NoteBoard; close: () => void;
  save: (value: NoteDraft) => Promise<void>; assistant?: boolean;
  retrySync?: () => void; pendingOpen?: boolean;
};

export default function NoteEditor(props: EditorProps) {
  const { initial, session, board, close } = props;
  const { language } = useLanguage();
  const toast = useToast();
  const source = initial.id ?? initial.sourceNoteId;
  const access = useNoteItem(session, board, source ?? null);
  const checking = access.loading || !!access.temporary;
  const denied = !!source && !checking && access.note?.author_id !== session.member_id;
  useEffect(() => {
    if (denied) {
      close();
      toast.error(noteCopy[language].denied);
    }
  }, [denied, close, toast, language]);
  if (denied) return null;
  return <DraftEditor {...props} checking={checking} retryAccess={access.temporary ? access.retry : undefined}
    archived={!!initial.id && !!access.note?.archived} />;
}

// Keep the draft and pending blobs in this component while the original
// occurrence moves off the board. Do not show or save them during a lookup.
function DraftEditor({ initial, members, session, board, close, save, assistant = false, retrySync, pendingOpen,
  archived, checking, retryAccess }: EditorProps & { archived: boolean; checking: boolean; retryAccess?: () => void }) {
  const {language,t}=useLanguage();
  const {notes,mixed_notes:mixed}=board;
  const l=noteCopy[language];
  const [draft,set]=useState(initial);
  const [rows,setRows]=useState(()=>editorBlocks(initial));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<keyof typeof l>();
  const [discard,setDiscard]=useState(false);
  const [dirty,mark]=useState(false);
  const [active,select]=useState<string>();
  const [menu,open]=useState<"templates"|"record"|"block"|Preference>();
  const [added,remember]=useState<EditorBlock[]>();
  const [remove,requestRemoval]=useState(false);
  const fields=useRef<HTMLDivElement>(null);
  const picker=useRef<HTMLInputElement>(null);
  const saving=useRef(false);
  const accessVersion=useRef(0);
  const offline=!!retrySync;
  useLayoutEffect(() => () => { accessVersion.current++; }, [archived, checking, offline]);
  const uploaded=useRef(new WeakMap<Blob,string>());
  const [context]=useState(()=>captureMessageCacheContext(session));
  const choices=members.filter(m=>m.status==="active"&&m.id!==session.member_id);
  const template=draft.kind==="template";
  const hasList=!template&&rows.some(r=>r.type==="item");
  const scope=draft.audience===null ? l.everyone : draft.audience.length ? l.selected+" ("+draft.audience.length+")" : l.private;
  const category=categoryLabel(draft.category,l) || l.category;
  const index=rows.findIndex(r=>r.id===active);
  const selected=rows[index];
  const presets=useMemo(()=>templates(language),[language]);
  const own=notes.filter(n=>n.kind==="template");
  const itemCount=rows.filter(r=>r.type==="item").length;
  const mediaCount=rows.filter(r=>r.type==="image"||r.type==="audio").length;

  function update(changes:Partial<NoteDraft>){
    mark(true);set({...draft,...changes});setError(undefined);
  }
  function replace(next:EditorBlock[]){
    mark(true);setRows(next);setError(undefined);
  }
  function exit(){
    if(busy)return;
    if(dirty||menu==="record")setDiscard(true);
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
      setError("capacity");return;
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
    if(files.length+mediaCount>20||files.length+rows.length>180){setError("capacity");return}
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
    }catch{setError("tooLarge")}
    finally{setBusy(false)}
  }
  async function submit(){
    if(saving.current||busy||retrySync||checking)return;
    const version=accessVersion.current;
    const useful=rows.filter(r=>!("text" in r)||r.text.trim());
    if(!mixed&&!template&&(useful.some(r=>r.type==="image"||r.type==="audio"||r.type==="text"&&r.style&&r.style!=="plain")||
        (useful.length>1&&useful.some(r=>r.type==="text"))))return setError("upgrading");
    const checklist=useful.some(r=>r.type==="item");
    const body=useful.flatMap(r=>r.type==="text"?[r.text]:[]).join("\n");
    if(!mixed&&draft.id&&!template&&checklist!==(draft.kind==="list"))return setError("upgrading");
    if(body.length>5000||useful.length>180||itemCount>80||mediaCount>20)return setError("capacity");
    if((!useful.length&&!draft.title.trim())||(template&&(!draft.title.trim()||!checklist)))return setError("invalid");
    if(!archived&&draft.audience?.some(id=>!choices.some(m=>m.id===id)))return setError("unknown");
    saving.current=true;setBusy(true);
    try{
      assertMessageContext(context);
      const value=await composeDraft(draft,useful,async file=>{
        assertMessageContext(context);
        if(version!==accessVersion.current)throw Error("note_changed");
        const known=uploaded.current.get(file);
        if(known)return known;
        const name=await uploadNoteFile(session,file);
        uploaded.current.set(file,name);
        return name;
      });
      assertMessageContext(context);
      if(version!==accessVersion.current)return;
      await save(archived ? privateCopy(value) : value);
    }catch(e){
      if(version===accessVersion.current)setError((e as Error)?.message?.startsWith("note_")?"denied":"error");
    }finally{saving.current=false;setBusy(false)}
  }
  const confirmDiscard=discard&&<NoteSheet title={l.discard} close={()=>setDiscard(false)}>
    <div className="flex gap-3"><button className="btn-secondary flex-1" onClick={()=>setDiscard(false)}>{l.cancel}</button>
      <button className="btn-primary flex-1" onClick={close}>{l.discard}</button></div>
  </NoteSheet>;
  // Keep the same first child across the two sheets. A native picker can
  // return during the lookup, and an uninserted take still belongs to this draft.
  const mediaTools=!template&&<>
    <input hidden ref={picker} type="file" multiple accept="image/*" aria-label={l.image} disabled={busy}
      onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";void images(files)}}/>
    {menu==="record"&&<NoteRecorder suspended={checking||discard} close={()=>open(undefined)}
      insert={({blob,seconds})=>add([{type:"audio",file:"",pending:blob,seconds,id:crypto.randomUUID()}])}/>}
  </>;
  if(checking)return <NoteSheet title={l.edit} close={exit}>
    {mediaTools}
    {retryAccess ? <>
      <p className="nt-error" role="alert">{l.draftOffline}</p>
      <button className="btn-secondary mt-3" onClick={retryAccess}>{l.retry}</button>
    </> : <p role="status">{t("commonLoading")}</p>}
    {confirmDiscard}
  </NoteSheet>;
  const footer=!template&&<div className="nt-tools">
    {pendingOpen && <p className="nt-hint" role="status">{l.openAfterEdit}</p>}
    {added&&<div className="nt-inserted" role="status">{l.inserted}
      <button className="nt-inline" disabled={busy} onClick={()=>{
        replace(undoInsert(rows,added));remember(undefined);select(undefined);
      }}>{l.undo}</button>
    </div>}
    {!mixed&&<p className="nt-availability" role="status">{l.mediaPending}</p>}
    <fieldset className="nt-toolbar" disabled={busy}>
      <button onClick={()=>add([paragraph()])}><b aria-hidden>Aa</b>{l.text}</button>
      <button onClick={()=>add([checklistItem()])}><ClipboardDocumentCheckIcon aria-hidden/>{l.list}</button>
      <button disabled={!mixed} onClick={()=>picker.current?.click()}><PhotoIcon aria-hidden/>{l.image}</button>
      <button disabled={!mixed} onClick={()=>{if(mediaCount>=20||rows.length>=180)setError("capacity");else open("record")}}><MicrophoneIcon aria-hidden/>{l.sound}</button>
      <button onClick={()=>open("templates")}><RectangleStackIcon aria-hidden/>{l.templateTool}</button>
    </fieldset>
  </div>;
  let itemIndex=0;
  return <NoteSheet title={assistant?l.assistant:template?l.newTemplate:draft.id?l.edit:l.new} close={exit} footer={footer}
    action={retrySync
      ? <button className="btn-primary px-4" onClick={retrySync}>{l.retry}</button>
      : <button className="btn-primary px-4" disabled={busy} onClick={submit}>{archived?l.saveCopy:l.save}</button>}>
    {mediaTools}
    {retrySync && <p className="nt-error" role="alert">{l.draftOffline}</p>}
    {assistant&&<p className="nt-hint">{l.preview}</p>}
    {archived&&<p role="status" className="nt-hint">{l.periodEnded}</p>}
    {error&&!(mixed&&error==="upgrading")&&<p role="alert" className="nt-error">{l[error]}</p>}
    <fieldset disabled={busy} className="nt-editor-fields">
      <div className="nt-paper nt-edit" data-color={draft.color}>
        <input aria-label={template?l.templateTitle:l.title} placeholder={template?l.templateTitle:l.title}
          className="nt-title" maxLength={100} value={draft.title} onFocus={()=>select(undefined)}
          onChange={e=>update({title:e.target.value})}/>
        <div className="nt-options">
          <button aria-haspopup="dialog" aria-label={draft.category?l.category+" · "+category:l.category}
            onClick={()=>open("category")}>
            <TagIcon aria-hidden/><span>{category}</span><ChevronDownIcon aria-hidden/>
          </button>
          {!template&&!archived&&<button aria-haspopup="dialog" aria-label={l.scope+" · "+scope} onClick={()=>open("scope")}>
            {draft.audience?.length===0?<LockClosedIcon aria-hidden/>:<UsersIcon aria-hidden/>}
            <span>{scope}</span><ChevronDownIcon aria-hidden/>
          </button>}
          <button aria-haspopup="dialog" aria-label={l.currentSettings} onClick={()=>open("appearance")}>
            <SwatchIcon aria-hidden/>
          </button>
        </div>
        <div className="nt-writing" ref={fields}>
          {rows.map((row,i)=>{
            const itemLabel=row.type==="item"?l.item+" "+(++itemIndex):"";
            return <div className="nt-field nt-block" data-row={row.id} data-active={active===row.id}
              key={row.id} onFocus={()=>select(row.id)} onPointerDown={()=>select(row.id)}>
              {row.type==="text"?<textarea aria-label={l.body} rows={Math.min(16,row.text.split("\n").length)} data-style={row.style}
                placeholder={l.body} maxLength={5000} value={row.text}
                onChange={e=>replace(rows.map(b=>b===row?{...row,text:e.target.value}:b))}/>:
               row.type==="item"?<>
                <span aria-hidden className="nt-box">{!archived&&row.by&&<CheckIcon className="h-5 w-5"/>}</span>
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
        {(template||hasList||draft.sticker)&&<div className="nt-end">
          {(template||hasList)&&<button className="nt-inline" disabled={itemCount>=80}
            onClick={()=>add([checklistItem()],rows.at(-1)?.id)}><PlusIcon aria-hidden/>{l.add}</button>}
          {draft.sticker&&<Art sticker={draft.sticker}/>}
        </div>}
        {hasList&&!archived&&<button className="nt-repeat" aria-haspopup="dialog" onClick={()=>open("repeat")}>
          <ArrowPathIcon aria-hidden/>{l.repeat}<span>{schedule(draft.weekdays,l)}</span><ChevronDownIcon aria-hidden/>
        </button>}
      </div>
    </fieldset>
    {(menu==="category"||menu==="appearance"||(!archived&&(menu==="scope"||menu==="repeat")))&&
      <NotePreferences mode={menu} draft={draft} members={choices} notes={notes} hasList={hasList}
        close={()=>open(undefined)} apply={update}/>}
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
    {confirmDiscard}
  </NoteSheet>;
}
