"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowDownIcon, CalendarDaysIcon as ActiveCalendar, ChatBubbleOvalLeftIcon as ActiveChat,
  ClipboardDocumentListIcon as ActiveNotes, PhotoIcon as ActiveAlbum, UserCircleIcon as ActiveProfile,
} from "@heroicons/react/24/solid";
import { ChatBubbleOvalLeftIcon, CalendarDaysIcon, ClipboardDocumentListIcon, PhotoIcon, UserCircleIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "@/components/LanguageProvider";
import { noteLabel } from "@/lib/notes/labels";
import type { LocalSession } from "@/lib/authLocal";
import { readScheduleAttentionDot, writeScheduleAttentionDot } from "@/lib/scheduleAttention";
import { useIntentLink } from "./useIntentLink";

type Props = { session: LocalSession } & (
  | { current: "/chat"; showLatest: boolean; onLatest: () => void; attention: boolean; clearAttention: () => void }
  | { current: "/album" | "/schedule" | "/notes" | "/me" }
);

export default function FamilyDock(props: Props) {
  const { current, session } = props;
  const { language, t } = useLanguage();
  const intentLink = useIntentLink();
  const [keyboard, setKeyboard] = useState(false);
  const [savedDot, setSavedDot] = useState(false);
  useEffect(() => {
    // The chat composer already tracks the visual viewport and the live reminder.
    if (current === "/chat") return;
    const viewport = window.visualViewport;
    const resize = () => setKeyboard(viewport?.scale === 1 && innerHeight - viewport.height > 100);
    const read = () => setSavedDot(readScheduleAttentionDot(session));
    read();
    resize();
    viewport?.addEventListener("resize", resize);
    window.addEventListener("pageshow", resize);
    window.addEventListener("storage", read);
    return () => {
      viewport?.removeEventListener("resize", resize);
      window.removeEventListener("pageshow", resize);
      window.removeEventListener("storage", read);
    };
  }, [current, session]);

  const attention = props.current === "/chat" ? props.attention : current !== "/schedule" && savedDot;
  function clearAttention() {
    if (props.current === "/chat") props.clearAttention();
    else writeScheduleAttentionDot(session, false);
  }
  const latest = props.current === "/chat" && props.showLatest;
  const tabs = [
    ["/chat", t(latest ? "chatLatest" : "settingsChatLink"), ChatBubbleOvalLeftIcon, latest ? ArrowDownIcon : ActiveChat],
    ["/album", t("albumMineTitle"), PhotoIcon, ActiveAlbum],
    ["/schedule", t("scheduleTitle"), CalendarDaysIcon, ActiveCalendar],
    ["/notes", noteLabel[language].name, ClipboardDocumentListIcon, ActiveNotes],
    ["/me", t("meTitle"), UserCircleIcon, ActiveProfile],
  ] as const;
  return (
    <nav className={current === "/chat" ? "chat-dock" : "chat-dock family-dock"}
      data-keyboard={keyboard} aria-label={t("chatNavigation")}>
      {tabs.map(([href, label, Icon, ActiveIcon]) => {
        if (current === href) return (
          <button key={href} type="button" className="native-press" aria-current="page"
            title={current === "/chat" ? t("chatLatest") : label} aria-label={label}
            onClick={props.current === "/chat" ? props.onLatest : () => window.scrollTo({ top: 0 })}>
            <ActiveIcon aria-hidden />
          </button>
        );
        const dot = href === "/schedule" && attention;
        // Keep the existing chat → album prefetch, warm other tabs only on intent.
        return (
          <Link key={href} {...(current === "/chat" && href === "/album" ? { href } : intentLink(href))}
            className="native-press relative" title={label}
            aria-label={dot ? label + " · " + t("chatNewSchedule") : label}
            onClick={href === "/schedule" ? clearAttention : undefined}>
            <Icon aria-hidden />
            {dot && <span aria-hidden className="absolute left-1/2 top-1 ml-1.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white" />}
          </Link>
        );
      })}
    </nav>
  );
}
