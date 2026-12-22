"use client";

import { memo, useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { calendarLabel, formatTime } from "@/lib/format";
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
    matches: (key?: string) => selected === key,
    subscribe(key: string | undefined, notify: () => void) {
      if (key) subscribers.set(key, notify);
      return () => { if (key && subscribers.get(key) === notify) subscribers.delete(key); };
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

function useSelected(selection: Selection, id?: string) {
  const subscribe = useCallback((notify: () => void) => selection.subscribe(id, notify), [selection, id]);
  return useSyncExternalStore(subscribe, () => selection.matches(id), () => false);
}

type Props = Omit<ChatMessageProps, keyof ChatMessageActions | "mediaActive" | "highlighted" | "assistantCardSubmitting"> & {
  highlight: Selection;
  submitting: Selection;
  actions: ChatMessageActions;
  messageNodes: MutableRefObject<Map<string, HTMLDivElement>>;
  canOpenActions: boolean;
  compactMode: "full" | "measure" | "estimate";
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
  actions, messageNodes, canOpenActions, previous, compactMode, highlight, submitting, ...props
}: Props) {
  const { language, t } = useLanguage();
  const { message } = props;
  const { id } = message;
  const highlighted = useSelected(highlight, id);
  const assistantCardSubmitting = useSelected(submitting, props.assistantCard?.id);
  const date = new Date(message.created_at);
  const priorDate = previous && new Date(previous.created_at);
  const startsDay = date.toDateString() !== priorDate?.toDateString();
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
  const compactContent = compactMode !== "full" && sender && message.message_type === "text" &&
    !message.recipient_member_id && !message.effect_id && !message.deleted_at && !message.upload_status &&
    message.content && !/https?:\/\/|www\./i.test(message.content) ? (
      <>
        <a data-continuation={continuation} className="sr-only"
          href={`/album?member=${encodeURIComponent(sender.id)}`}
          aria-label={`${t("albumOpenAria")} · ${sender.nickname} · ${formatTime(message.created_at, language)}`} />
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
        messageId={id}
        compactContent={compactContent}
        // Only short, ordinary messages above the recent window may use
        // an initial estimate. Long text needs its actual wrapped height.
        estimate={compactMode === "estimate" && compactContent && message.content && /^[^\r\n]{1,10}$/.test(message.content)
          ? (continuation ? "2.75rem" : "5.5rem") : undefined}
        needsMedia={Boolean(sender?.avatar_url) || message.message_type === "image" || message.message_type === "audio"}
        keepImageHeight={message.message_type === "image" && !!message.image_url && !message.deleted_at}
        forceActive={highlighted || Boolean(message.upload_status)}
      >
        {(mediaActive) => (
          <ChatMessage {...props} {...actions}
            highlighted={highlighted}
            assistantCardSubmitting={assistantCardSubmitting}
            continuation={continuation}
            mediaActive={mediaActive}
            onRequestActions={canOpenActions ? actions.onRequestActions : undefined}
          />
        )}
      </ChatMessageViewport>
    </>
  );
});

export default ChatMessageRow;
