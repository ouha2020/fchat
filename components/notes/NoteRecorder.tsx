"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowPathIcon, CheckIcon, MicrophoneIcon, PauseIcon, PlayIcon, StopIcon } from "@heroicons/react/24/outline";
import { noteCopy } from "@/lib/notes/copy";
import { MAX_UPLOAD_BYTES } from "@/lib/validationClient";
import { pickMimeType } from "@/lib/recordingService";
import { useLanguage } from "../LanguageProvider";
import { Clip } from "./NoteAttachment";
import NoteSheet from "./NoteSheet";

const limit = 60_000;
type Take = {blob:Blob;seconds:number};
type Active = {stop:()=>void; toggle:()=>void; cancel:()=>void};
type Phase = "idle"|"starting"|"recording"|"paused"|"stopping"|"previewAudio";

function time(ms:number) {
  const s=Math.floor(ms/1000);
  return s>=60?"01:00":"00:"+String(s).padStart(2,"0");
}

export default function NoteRecorder({close,insert,suspended}:{
  close:()=>void;insert:(clip:Take)=>void;suspended:boolean;
}) {
  const l=noteCopy[useLanguage().language];
  const [phase,phaseTo]=useState<Phase>("idle");
  const [elapsed,show]=useState(0);
  const [takes,keep]=useState<Take[]>([]);
  const [failed,fail]=useState(false);
  const [discard,ask]=useState(false);
  const active=useRef<Active|null>(null);
  const version=useRef(0);
  const waveform=useRef<HTMLCanvasElement>(null);
  const current=takes[0];

  useLayoutEffect(()=>{
    const stop=()=>{if(document.hidden)active.current?.stop()};
    const end=()=>{version.current++;active.current?.cancel();active.current=null};
    const onPageHide=()=>{end();phaseTo("idle");keep([]);show(0)};
    document.addEventListener("visibilitychange",stop);
    window.addEventListener("pagehide",onPageHide);
    return ()=>{
      end();
      document.removeEventListener("visibilitychange",stop);
      window.removeEventListener("pagehide",onPageHide);
    };
  },[]);

  // Keep the takes in the owning draft, but never record, resume capture or
  // leave a playable URL mounted while access to the occurrence is uncertain.
  useLayoutEffect(()=>{
    if(!suspended)return;
    if(active.current)active.current.stop();
    else if(phase==="starting"){
      version.current++;
      phaseTo(current?"previewAudio":"idle");
    }
  },[suspended,phase,current]);

  async function start(){
    if(suspended||active.current||phase==="starting"||phase==="stopping")return;
    const token=++version.current;
    phaseTo("starting");fail(false);show(0);
    let stream:MediaStream|undefined;
    let context:AudioContext|undefined;
    let interval:number|undefined;
    let deadline:number|undefined;
    const cleanup=()=>{
      clearInterval(interval);clearTimeout(deadline);
      stream?.getTracks().forEach(track=>track.stop());
      if(context?.state!=="closed")void context?.close().catch(()=>{});
    };
    function error(){
      cleanup();
      if(token!==version.current)return;
      version.current++;
      active.current=null;phaseTo(current?"previewAudio":"idle");fail(true);
    }
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(token!==version.current){cleanup();return}
      if(document.hidden){error();return}
      const type=pickMimeType();
      const recorder=new MediaRecorder(stream,{...(type?{mimeType:type}:{}),audioBitsPerSecond:64000});
      const pieces:Blob[]=[];
      let stored=0,startAt=performance.now(),paused=false,stopping=false;
      const duration=()=>Math.min(limit,stored+(paused?0:performance.now()-startAt));
      let analyser:AnalyserNode|undefined;
      const data=new Uint8Array(256);
      try{
        context=new AudioContext();
        analyser=context.createAnalyser();analyser.fftSize=data.length;
        context.createMediaStreamSource(stream).connect(analyser);
        void context.resume().catch(()=>{});
      }catch{ /* Recording works without a live meter. */ }
      function stop(){
        if(stopping||token!==version.current)return;
        stopping=true;stored=duration();show(stored);phaseTo("stopping");
        clearInterval(interval);clearTimeout(deadline);
        if(recorder.state!=="inactive")recorder.stop();
        stream?.getTracks().forEach(t=>t.stop());
      }
      function toggle(){
        if(stopping)return;
        if(paused){
          stream?.getAudioTracks().forEach(t=>{t.enabled=true});
          recorder.resume();startAt=performance.now();paused=false;phaseTo("recording");
          deadline=window.setTimeout(stop,limit-stored);
        }else{
          stored=duration();paused=true;clearTimeout(deadline);
          recorder.pause();stream?.getAudioTracks().forEach(t=>{t.enabled=false});
          show(stored);phaseTo("paused");
        }
      }
      recorder.ondataavailable=e=>{if(e.data.size)pieces.push(e.data)};
      recorder.onerror=error;
      recorder.onstop=()=>{
        cleanup();
        if(token!==version.current)return;
        active.current=null;
        const blob=new Blob(pieces,{type:recorder.mimeType||pieces[0]?.type||type});
        if(!stopping||stored<250||!blob.size||blob.size>MAX_UPLOAD_BYTES){error();return}
        const seconds=Math.max(1,Math.round(stored/1000));
        keep(current?[{blob,seconds},current]:[{blob,seconds}]);phaseTo("previewAudio");
      };
      stream.getAudioTracks()[0].onended=stop;
      recorder.start();
      startAt=performance.now();
      active.current={stop,toggle,cancel:()=>{
        stopping=true;
        if(recorder.state!=="inactive")recorder.stop();
        cleanup();
      }};
      phaseTo("recording");
      deadline=window.setTimeout(stop,limit);
      interval=window.setInterval(()=>{
        if(paused||stopping)return;
        const ms=duration();
        if(ms>=limit){stop();return}
        show(ms);
        const ctx=waveform.current?.getContext("2d");
        if(!ctx||!analyser)return;
        analyser.getByteTimeDomainData(data);
        ctx.clearRect(0,0,480,80);ctx.fillStyle="#416044";
        for(let i=0;i<60;i++){
          const h=Math.max(4,Math.min(76,Math.abs(data[i*4]-128)*2));
          ctx.fillRect(i*8,40-h/2,4,h);
        }
      },100);
    }catch{error()}
  }

  function dismiss(){
    if(active.current){active.current.stop();return}
    if(phase==="starting"){version.current++;phaseTo(current?"previewAudio":"idle");return}
    if(current)ask(true);else close();
  }
  if(suspended)return null;
  const live=phase==="recording"||phase==="paused";
  const pending=phase==="starting"||phase==="stopping";
  return <NoteSheet title={phase==="previewAudio"?l.previewAudio:l.sound} close={dismiss}>
    <div className="nt-recorder">
      {failed&&<p role="alert" className="nt-error">{l.recordError}</p>}
      {phase==="previewAudio" && current ? <>
        <b className="nt-clock">{time(current.seconds*1000)}</b>
        <Clip blob={current.blob} label={l.previewAudio}/>
        <div className="nt-row">
          <button className="btn-secondary" onClick={start}><ArrowPathIcon aria-hidden className="h-5 w-5"/>{l.tryAgain}</button>
          <button className="btn-primary flex-1" onClick={()=>insert(current)}><CheckIcon aria-hidden className="h-5 w-5"/>{l.addAudio}</button>
        </div>
        {takes[1]&&<button className="nt-inline" onClick={()=>keep([takes[1],current])}>{l.previous}</button>}
      </> : <>
        <span role="status">{pending?l.waiting:live?(phase==="paused"?l.paused:l.recording):l.recordHint}</span>
        <b className="nt-clock">{time(elapsed)} <small>/ 01:00</small></b>
        {live&&<canvas width={480} height={80} aria-hidden ref={waveform}/>}
        {live?<div className="nt-row">
          <button className="btn-secondary" onClick={()=>active.current?.toggle()}>
            {phase==="paused"?<PlayIcon className="h-5 w-5"/>:<PauseIcon className="h-5 w-5"/>}
            {phase==="paused"?l.resume:l.pause}
          </button>
          <button className="btn-primary flex-1" onClick={()=>active.current?.stop()}><StopIcon className="h-6 w-6 fill-current"/>{l.stop}</button>
        </div>:<button disabled={pending} className="btn-primary" onClick={start}><MicrophoneIcon className="h-6 w-6"/>{l.start}</button>}
        {live&&<p className="nt-hint">{elapsed>=50000?Math.ceil((limit-elapsed)/1000)+" "+l.secondsLeft:l.recordHint}</p>}
      </>}
    </div>
    {discard&&<NoteSheet title={l.dropRecording} close={()=>ask(false)}>
      <div className="nt-row"><button className="btn-secondary flex-1" onClick={()=>ask(false)}>{l.cancel}</button>
        <button className="btn-primary flex-1" onClick={close}>{l.delete}</button></div>
    </NoteSheet>}
  </NoteSheet>;
}
