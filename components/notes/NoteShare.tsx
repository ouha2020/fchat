"use client";
import Link from "next/link";
import { createContext, useContext } from "react";
import { ClipboardDocumentListIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "../LanguageProvider";
import type { Share } from "@/lib/notes/model";
import { noteLabel } from "@/lib/notes/labels";

export const NoteShares = createContext<Record<string,Share> | undefined>(undefined);

export default function NoteShare({ id, sender }: { id: string; sender?: string }) {
  const shares = useContext(NoteShares);
  const { language } = useLanguage();
  const label = noteLabel[language], card = shares?.[id];
  if (!card) return null;
  return <Link href={`/notes?item=${card.id}`} className="section-card mx-auto my-2 flex w-[88%] min-w-0 items-center gap-3 bg-white">
    <ClipboardDocumentListIcon className="h-7 w-7 shrink-0 text-brand-700" />
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
      <span className="block text-sm text-stone-600">{sender} {label.shared}</span>
      <strong>{card.title || label.name}</strong>
    </span>
    {!!card.total && <span className="shrink-0 font-semibold text-brand-800">{card.done} / {card.total}</span>}
    <ChevronRightIcon className="h-4 w-4 shrink-0" />
  </Link>;
}
