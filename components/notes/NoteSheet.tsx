"use client";
import { useLayoutEffect, useRef, useId, type ReactNode } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "../LanguageProvider";
import Xiaoya from "../ui/Xiaoya";
import type { Sticker } from "@/lib/notes/model";
import "./notes.css";

export function Art({ sticker }: { sticker: Sticker }) {
  if (!sticker) return null;
  return sticker === "sprout" ? <Xiaoya className="nt-art" pose="smile" />
    : <svg aria-hidden="true" className="nt-art"><use href={`/ui-icons/notes.svg#art-${sticker}`} /></svg>;
}

export default function NoteSheet({ title, close, action, footer, children }: {
  title: string; close: () => void; action?: ReactNode; footer?: ReactNode; children: ReactNode;
}) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // Close the dialog while it is still mounted so the browser can restore focus.
  useLayoutEffect(() => {
    const node = ref.current!;
    const viewport = window.visualViewport;
    const fit = () => {
      node.style.bottom = `${Math.max(0, innerHeight - (viewport?.height ?? innerHeight) - (viewport?.offsetTop ?? 0))}px`;
      node.style.maxHeight = `${Math.max(0, (viewport?.height ?? innerHeight) - 12)}px`;
    };
    fit();
    node.showModal();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      node.close();
    };
  }, []);
  return <dialog ref={ref} className={footer ? "nt-sheet nt-compose" : "nt-sheet"} aria-labelledby={heading}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="nt-bar">
      <button type="button" className="nt-tool" aria-label={t("commonCancel")} onClick={close}><XMarkIcon /></button>
      <h2 id={heading} className="min-w-0 flex-1 text-center font-bold">{title}</h2>
      {action ?? <span className="w-11" />}
    </div>
    <div className="nt-scroll native-scroll">{children}</div>
    {footer}
  </dialog>;
}
