import { ChevronDownIcon, ChevronUpIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useMemo, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import type { FamilyMember } from "@/types/member";
import type { Message } from "@/types/message";

type Props = {
  messages: Message[];
  members: Map<string, FamilyMember>;
  onJump: (id: string) => void;
  onClose: () => void;
  onLoadOlder: () => Promise<void>;
  loading: boolean;
  atStart: boolean;
};

// Search only the rows the chat can already display. Never persist the query
// or index media references, recalled content or system event payloads.
export default function ChatSearch({ messages, members, onJump, onClose, onLoadOlder, loading, atStart }: Props) {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const term = query.trim().normalize("NFKC").toLowerCase();
  const matches = useMemo(() => {
    if (!term) return [];
    return messages.filter((m) => {
      if (m.deleted_at || m.message_type === "system" || m.upload_status) return false;
      const sender = m.sender_member_id && members.get(m.sender_member_id)?.nickname;
      const text = m.message_type === "text" ? m.content : m.message_type === "location" ? m.address : "";
      return sender?.normalize("NFKC").toLowerCase().includes(term) || text?.normalize("NFKC").toLowerCase().includes(term);
    });
  }, [members, messages, term]);
  const index = matches.findIndex((m) => m.id === selected);
  function step(direction: number) {
    if (!matches.length) return;
    const start = index < 0 ? (direction < 0 ? matches.length - 1 : 0)
      : (index + direction + matches.length) % matches.length;
    const id = matches[start].id;
    setSelected(id);
    onJump(id);
  }

  return (
    <div role="search" aria-label={t("commonSearch")} className="w-full min-w-0"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}>
      <div className="flex items-center gap-1">
        <input type="search" autoFocus autoComplete="off" spellCheck={false}
          className="field flex-1" enterKeyHint="search" value={query}
          aria-label={t("chatFindHint")} placeholder={t("commonSearch")}
          onChange={(e) => { setQuery(e.target.value); setSelected(null); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              step(e.shiftKey ? 1 : -1);
            }
          }} />
        <button type="button" className="btn-ghost btn-icon shrink-0" disabled={!matches.length}
          aria-label={t("chatOlderHit")} onClick={() => step(-1)}>
          <ChevronUpIcon className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" className="btn-ghost btn-icon shrink-0" disabled={!matches.length}
          aria-label={t("chatNewerHit")} onClick={() => step(1)}>
          <ChevronDownIcon className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" className="tool-icon-button native-press" onClick={onClose}
          aria-label={t("commonCloseSearch")}>
          <XMarkIcon className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="flex min-h-10 items-center justify-between gap-2 px-1 text-xs text-slate-600">
        <span role="status" className="min-w-0 break-words tabular-nums">
          {!term ? t("chatFindHint") : !matches.length ? t("chatNotFound")
            : index < 0 ? t("chatMatches", { count: matches.length }) : (index + 1) + " / " + matches.length}
        </span>
        {atStart ? <span>{t("chatStartReached")}</span> : (
          <button type="button" className="native-press min-h-11 max-w-[50%] shrink-0 rounded-xl px-1 font-semibold text-brand-800"
            disabled={loading} onClick={() => void onLoadOlder()}>
            {loading ? t("commonLoading") : t("chatLoadEarlier")}
          </button>
        )}
      </div>
    </div>
  );
}
