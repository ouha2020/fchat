"use client";

import { memo, PureComponent, useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore, type MutableRefObject, type ReactElement } from "react";
import type { Message } from "@/types/message";
import { calendarLabel, formatTime, localDayNumber } from "@/lib/format";
import { hasLinkCandidate } from "@/lib/linkify";
import { firstExpandedRow } from "@/lib/chatTimeline";
import ChatMessage, { type ChatMessageProps } from "@/components/ChatMessage";
import { useLanguage } from "@/components/LanguageProvider";
import ChatMessageViewport from "@/components/ChatMessageViewport";

export type ChatMessageActions = Pick<ChatMessageProps,
  | "onConfirmAssistantCard" | "onCancelAssistantCard" | "onSubmitAssistantCardEdit"
  | "onOpenAssistantSchedule" | "onCompleteAssistantTask" | "onSnoozeAssistantTask"
  | "onRequestActions" | "onReplayEffect" | "onRetryUpload"
>;

// A jump or card submission invalidates only the previously selected row
// and its replacement, without rebuilding the whole message list.
function createSelection() {
  let selected: string | null = null;
  const subscribers = new Map<string, () => void>();
  return {
    matches: (key: string) => selected === key,
    subscribe(key: string, notify: () => void) {
      subscribers.set(key, notify);
      return () => { if (subscribers.get(key) === notify) subscribers.delete(key); };
    },
    select(key: string | null) {
      if (key === selected) return;
      const last = selected;
      selected = key;
      if (last) subscribers.get(last)?.();
      if (key) subscribers.get(key)?.();
    },
  };
}

type Selection = ReturnType<typeof createSelection>;

export function useRowSelection(id: string | null) {
  const [selection] = useState(createSelection);
  useLayoutEffect(() => { selection.select(id); }, [selection, id]);
  return selection;
}

function useSelected(selection: Selection, id: string) {
  const subscribe = useCallback((notify: () => void) => selection.subscribe(id, notify), [selection, id]);
  return useSyncExternalStore(subscribe, () => selection.matches(id), () => false);
}

function CardMessage({ submitting, ...props }: ChatMessageProps & {
  assistantCard: NonNullable<ChatMessageProps["assistantCard"]>;
  submitting: Selection;
}) {
  const busy = useSelected(submitting, props.assistantCard.id);
  return <ChatMessage {...props} assistantCardSubmitting={busy} />;
}

type Props = Omit<ChatMessageProps, keyof ChatMessageActions | "mediaActive" | "highlighted" | "assistantCardSubmitting"> & {
  today: number;
  scrollRoot: MutableRefObject<HTMLDivElement | null>;
  highlight: Selection;
  submitting: Selection;
  actions: ChatMessageActions;
  messageNodes: MutableRefObject<Map<string, HTMLDivElement>>;
  canOpenActions: boolean;
  compactMode: "full" | "observe" | "defer";
  previous?: ChatMessageProps["message"];
};

// One set of forwarding callbacks per thread. Each invocation sees the latest
// committed handlers without invalidating memoized rows on every page update.
export function useChatMessageActions(actionsRef: MutableRefObject<ChatMessageActions>) {
  return useMemo<ChatMessageActions>(() => ({
    onConfirmAssistantCard: (card) => actionsRef.current.onConfirmAssistantCard?.(card),
    onCancelAssistantCard: (card) => actionsRef.current.onCancelAssistantCard?.(card),
    onSubmitAssistantCardEdit: (card, edit) => actionsRef.current.onSubmitAssistantCardEdit?.(card, edit),
    onOpenAssistantSchedule: (card) => actionsRef.current.onOpenAssistantSchedule?.(card),
    onCompleteAssistantTask: (card) => actionsRef.current.onCompleteAssistantTask?.(card),
    onSnoozeAssistantTask: (card) => actionsRef.current.onSnoozeAssistantTask?.(card),
    onRequestActions: (message, point) => actionsRef.current.onRequestActions?.(message, point),
    onReplayEffect: (message) => actionsRef.current.onReplayEffect?.(message),
    onRetryUpload: (message) => actionsRef.current.onRetryUpload?.(message),
  }), [actionsRef]);
}

const ChatMessageRow = memo(function ChatMessageRow({
  actions, messageNodes, scrollRoot, today, canOpenActions, previous, compactMode, highlight, submitting, ...props
}: Props) {
  const { language, t } = useLanguage();
  const { message } = props;
  const { id } = message;
  const highlighted = useSelected(highlight, id);
  const date = new Date(message.created_at);
  const priorDate = previous && new Date(previous.created_at);
  const startsDay = !priorDate || date.getDate() !== priorDate.getDate() ||
    date.getMonth() !== priorDate.getMonth() || date.getFullYear() !== priorDate.getFullYear();
  const interval = priorDate ? date.getTime() - priorDate.getTime() : Infinity;
  // Never visually merge audiences or cross a recall, system event or day boundary.
  const continuation = !startsDay && interval >= 0 && interval <= 5 * 60_000 &&
    !!message.sender_member_id && previous?.sender_member_id === message.sender_member_id &&
    message.message_type === "text" && previous.message_type === "text" &&
    !message.recipient_member_id && !previous.recipient_member_id &&
    !message.deleted_at && !previous.deleted_at && !message.effect_id && !previous.effect_id;
  const registerNode = useCallback((node: HTMLDivElement | null) => {
    if (node) messageNodes.current.set(id, node);
    else messageNodes.current.delete(id);
  }, [id, messageNodes]);
  const { sender } = props;
  const compactContent = compactMode !== "full" && message.sender_member_id && message.message_type === "text" &&
    !message.recipient_member_id && !message.effect_id && !message.deleted_at && !message.upload_status &&
    message.content && !hasLinkCandidate(message.content) ? (
      <>
        {sender ? <a className="sr-only"
          href={`/album?member=${encodeURIComponent(sender.id)}`}
          aria-label={`${t("albumOpenAria")} · ${sender.nickname} · ${formatTime(date, language, today)}`} />
          : <span className="sr-only">{t("commonUnknownMember")} · {formatTime(date, language, today)}</span>}
        {message.content}
      </>
    ) : null;

  return (
    <>
      {startsDay && (
        <div className="chat-day-label flex items-center justify-center py-0.5 text-xs font-medium text-slate-600">
          <time className="rounded-full bg-white/70 px-3 py-1 text-center [overflow-wrap:anywhere]" dateTime={message.created_at}>
            {calendarLabel(date, language, "chatDay")}
          </time>
        </div>
      )}
      <ChatMessageViewport
        registerNode={registerNode}
        scrollRoot={scrollRoot}
        messageId={id}
        compactContent={compactContent}
        continuation={message.deleted_at || message.message_type === "system" ? undefined : continuation}
        deferText={compactMode === "defer" && compactContent !== null}
        needsMedia={(!continuation && Boolean(sender?.avatar_url)) || message.message_type === "image" || message.message_type === "audio"}
        keepImageHeight={message.message_type === "image" && !!message.image_url && !message.deleted_at}
        forceActive={highlighted || Boolean(message.upload_status)}
      >
        {(mediaActive) => {
          const content = { ...props, ...actions, highlighted, continuation, mediaActive,
            onRequestActions: canOpenActions ? actions.onRequestActions : undefined };
          return props.assistantCard
            ? <CardMessage {...content} assistantCard={props.assistantCard} submitting={submitting} />
            : <ChatMessage {...content} />;
        }}
      </ChatMessageViewport>
    </>
  );
});

export default ChatMessageRow;

type ThreadProps = {
  messages: Message[];
  recentRows: number;
  unchangedPrefix: (before: Message[], after: Message[]) => number;
  renderRow: (messages: Message[], index: number, fullFrom: number, today: number) => ReactElement | ReactElement[] | null;
};

type ThreadState = {
  input: ThreadProps | null;
  elements: ReactElement[];
};

// Retain flat sibling keys for scroll anchors, focused links and playing audio.
// Derived React state keeps interrupted renders isolated. A new roster, card,
// gap, session or action policy changes renderRow and discards the prefix.
export class ChatThreadRows extends PureComponent<ThreadProps, ThreadState> {
  state: ThreadState = { input: null, elements: [] };

  static getDerivedStateFromProps(input: ThreadProps, { input: prior, elements }: ThreadState): ThreadState | null {
    const { messages, recentRows, renderRow, unchangedPrefix } = input;
    let start = 0;
    let shift = 0;
    if (prior && prior.renderRow === renderRow && prior.recentRows === recentRows &&
        prior.unchangedPrefix === unchangedPrefix) {
      if (messages === prior.messages) return null;
      // A gap inserts another element. Only use positional slicing on a
      // continuous page. Rebuild the tail as it crosses the compact boundary.
      if (elements.length === prior.messages.length) {
        shift = messages.length - prior.messages.length;
        start = Math.max(0, Math.min(unchangedPrefix(prior.messages, messages),
          Math.min(messages.length, prior.messages.length) - recentRows));
      }
    }
    const next = start ? elements.slice(0, start) : [];
    const fullFrom = firstExpandedRow(messages, recentRows);
    const today = localDayNumber(new Date());
    for (let index = start; index < messages.length; index++) {
      // Paging older history shifts the entire suffix. Its day labels and
      // grouping depend on both the row and its immediate predecessor.
      const old = index - shift;
      if (prior && shift > 0 && old > 0 && old < prior.messages.length - recentRows &&
          messages[index] === prior.messages[old] && messages[index - 1] === prior.messages[old - 1]) {
        next.push(elements[old]);
        continue;
      }
      const row = renderRow(messages, index, fullFrom, today);
      if (Array.isArray(row)) next.push(...row);
      else if (row) next.push(row);
    }
    return { input, elements: next };
  }

  render() {
    return this.state.elements;
  }
}
