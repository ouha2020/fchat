"use client";

import { CheckIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import type { FamilyMember } from "@/types/member";
import type { NoteBoard } from "@/lib/notes/model";
import { noteCopy } from "@/lib/notes/copy";
import { useLanguage } from "../LanguageProvider";
import { Art } from "./NoteSheet";

export default function NoteTimeline({board,members,open}:{
  board:NoteBoard; members:FamilyMember[]; open:(id:string)=>void;
}) {
  const {language}=useLanguage();
  const l=noteCopy[language];
  const today=new Date();
  const yesterday=new Date(today);
  yesterday.setDate(today.getDate()-1);
  const time=new Intl.DateTimeFormat(language,{hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const date=new Intl.DateTimeFormat(language,{year:"numeric",month:"short",day:"numeric",weekday:"short"});
  const groups=new Map<string,NoteBoard["inbox"]>();
  const notes=new Map(board.notes.map(n=>[n.id,n]));
  const names=new Map(members.map(m=>[m.id,m.nickname]));
  for(const e of [...board.inbox].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))){
    const d=new Date(e.at);
    if(!Number.isFinite(d.getTime())||!notes.has(e.id))continue;
    const day=d.toDateString();
    const group=groups.get(day)??[];
    group.push(e);
    groups.set(day,group);
  }
  if(!groups.size)return <p className="nt-hint">{l.emptyInbox}</p>;
  return <div className="nt-timeline">{Array.from(groups,([day,events])=>
    <section key={day}>
      <h3>{day===today.toDateString()?l.today:day===yesterday.toDateString()?l.yesterday:null}
        <small>{date.format(new Date(events[0].at))}</small></h3>
      <ol>{events.map(e=>{
        const note=notes.get(e.id)!;
        const marked=note.items.find(i=>i.at===e.at);
        return <li key={e.id}>
          <button className="nt-moment" data-unread={!e.read} onClick={()=>open(e.id)}>
            <time dateTime={e.at}>{time.format(new Date(e.at))}</time>
            <span className="nt-node"><CheckIcon aria-hidden/></span>
            <span className="min-w-0">
              <span className="nt-actor">{names.get(e.actor)??"—"} {l.last}{!e.read&&<em>{l.unread}</em>}</span>
              <strong>{e.title||l.list}</strong>
              <span className="nt-brief">{e.total}/{e.total} · {marked?.text||note.items.map(r=>r.text).join("、")}</span>
            </span>
            {note.sticker?<Art sticker={note.sticker}/>:<ChevronRightIcon className="m-auto h-5 w-5" aria-hidden/>}
          </button>
        </li>;
      })}</ol>
    </section>
  )}</div>;
}
