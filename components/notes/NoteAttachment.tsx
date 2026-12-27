"use client";

import { useEffect, useRef, useState } from "react";
import { PhotoIcon, SpeakerWaveIcon } from "@heroicons/react/24/outline";
import type { LocalSession } from "@/lib/authLocal";
import { captureMessageCacheContext, watchMessageContext } from "@/lib/messageCacheLifecycle";
import { acquireNoteFile } from "@/lib/notes/media";
import type { NoteMedia } from "@/lib/notes/model";
import { noteCopy } from "@/lib/notes/copy";
import { useLanguage } from "../LanguageProvider";
import NoteSheet from "./NoteSheet";

export function Clip({blob, label}:{blob: Blob; label: string}) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current!;
    const url = URL.createObjectURL(blob);
    audio.src = url;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return <audio controls controlsList="nodownload" preload="metadata" aria-label={label} ref={ref} />;
}

type Props = {
  session: LocalSession; noteId?:string;
  media: NoteMedia & {pending?:Blob};
};

export default function NoteAttachment({session,noteId,media}:Props) {
  const {language} = useLanguage();
  const l = noteCopy[language];
  const [expanded,expand] = useState(false);
  const [retry,setRetry] = useState(0);
  const [loaded,set] = useState<{file:string;noteId?:string;owner:LocalSession; url?:string; failed?:boolean}>();
  const container = useRef<HTMLDivElement>(null);
  const {file,pending,type} = media;
  useEffect(()=>{
    const context = captureMessageCacheContext(session);
    let cancelled = false;
    let fileView: ReturnType<typeof acquireNoteFile> | undefined;
    let url: string | undefined;
    function release(){
      cancelled = true;
      fileView?.release();
      if (url) URL.revokeObjectURL(url);
    }
    const off = watchMessageContext(context,()=>{release();set(undefined);expand(false)});
    async function load(){
      try {
        if (cancelled) return;
        if (!pending && noteId) fileView = acquireNoteFile(session, noteId, file);
        const blob = pending ?? await fileView?.request;
        if (!blob || cancelled) return;
        url=URL.createObjectURL(blob);
        set({file,noteId,owner:session,url});
      } catch {
        if (!cancelled) set({file,noteId,owner:session,failed:true});
      }
    }
    const observer: IntersectionObserver | null = !pending && typeof IntersectionObserver!=="undefined" ?
      new IntersectionObserver(entries=>{
        if (entries.some(e=>e.isIntersecting)) {observer?.disconnect();void load()}
      },{rootMargin:"160px"}) : null;
    if (observer) observer.observe(container.current!);
    else void load();
    return ()=>{observer?.disconnect();off();release()};
  },[file,session,noteId,pending,retry]);
  const active = loaded?.owner===session && loaded.file===file && loaded.noteId===noteId ? loaded : undefined;
  const Icon = type==="image" ? PhotoIcon : SpeakerWaveIcon;
  return <div ref={container} className="nt-attachment">
    {active?.failed ? <button className="nt-inline" onClick={()=>setRetry(r=>r+1)}>{l.mediaUnavailable} · {l.retry}</button>
      : !active?.url ? <Icon className="m-auto h-6 w-6" aria-hidden />
      : type==="audio" ? <audio aria-label={l.sound} src={active.url} controls controlsList="nodownload" preload="metadata" />
      : <>
        <button className="block w-full" onClick={()=>expand(true)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated local Blob URL */}
          <img src={active.url} alt={l.image} decoding="async" />
        </button>
        {expanded && <NoteSheet title={l.image} close={()=>expand(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated local Blob URL */}
          <img className="w-full rounded-2xl" src={active.url} alt={l.image} />
        </NoteSheet>}
      </>}
  </div>;
}
