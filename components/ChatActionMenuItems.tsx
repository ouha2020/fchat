"use client";

import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowUturnLeftIcon,
  BellAlertIcon,
  BellSlashIcon,
  ClipboardDocumentIcon,
  InformationCircleIcon,
  LockClosedIcon,
  PhotoIcon,
  RectangleStackIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useDialog } from "@/components/Dialog";
import { useLanguage } from "@/components/LanguageProvider";
import { calendarLabel } from "@/lib/format";
import { isMessageVisibleToSession } from "@/lib/messageList";
import type { LocalSession } from "@/lib/authLocal";
import type { ImportantNotification } from "@/types/importantNotification";
import type { AssistantActionCard } from "@/types/assistant";
import type { FamilyMember } from "@/types/member";
import type { Message } from "@/types/message";

const chatActionMenuButtonClass =
  "flex min-h-11 w-full items-center gap-2.5 whitespace-normal break-words px-3 py-2.5 text-left text-sm font-medium leading-5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-50";

interface Props {
  selectedActionMessage: Message;
  session: LocalSession;
  memberMap: ReadonlyMap<string, FamilyMember>;
  replyMember: FamilyMember | null | undefined;
  selectedActionCard: AssistantActionCard | null;
  selectedActionNotification: ImportantNotification | null;
  selectedActionCopyText: string | null;
  dismissedImportantIds: ReadonlySet<string>;
  canDeleteSelectedActionCard: boolean;
  sending: boolean;
  closeMessageActionMenu: () => void;
  onReply: (id: string) => void;
  onRecall: (id: string) => void;
  handleDeleteAssistantCard: (card: AssistantActionCard) => void;
  handleRetryImageUpload: (message: Message) => void;
  discardFailedImage: (message: Message) => void;
  handleCopyMessage: (message: Message) => void;
  handleSetMessageImageBackground: (message: Message) => void;
  handleAddMessageToAlbum: (message: Message) => void;
  handleDownloadAudio: (message: Message) => void;
  clearLocalNoticeDismissal: (id: string) => void;
  handleRemoveImportant: (id: string) => void;
  handleAddImportant: (id: string) => void;
}

export default function ChatActionMenuItems({
  selectedActionMessage,
  session,
  memberMap,
  replyMember,
  selectedActionCard,
  selectedActionNotification,
  selectedActionCopyText,
  dismissedImportantIds,
  canDeleteSelectedActionCard,
  sending,
  closeMessageActionMenu,
  onReply,
  onRecall,
  handleDeleteAssistantCard,
  handleRetryImageUpload,
  discardFailedImage,
  handleCopyMessage,
  handleSetMessageImageBackground,
  handleAddMessageToAlbum,
  handleDownloadAudio,
  clearLocalNoticeDismissal,
  handleRemoveImportant,
  handleAddImportant,
}: Props) {
  const { language, t } = useLanguage();
  const dialog = useDialog();

  function showMessageDetails(message: Message) {
    closeMessageActionMenu();
    if (!session || message.deleted_at || message.upload_status || !isMessageVisibleToSession(message, session)) return;
    const sender = message.sender_member_id ? memberMap.get(message.sender_member_id)?.nickname : null;
    const recipient = message.recipient_member_id && memberMap.get(message.recipient_member_id)?.nickname;
    const scope = message.recipient_member_id
      ? t("messageWhisperLabel") + " · " + t("messageWhisperTo", { nickname: recipient || t("commonUnknownMember") })
      : t("chatFamily");
    void dialog.alert({
      title: t("chatDetails"),
      message: [
        t("chatSentBy", { name: sender || t("commonUnknownMember") }),
        t("chatAudience", { audience: scope }),
        calendarLabel(message.created_at, language, "chatDay") + " · " + calendarLabel(message.created_at, language, "time"),
      ].join("\n"),
    });
  }

  return selectedActionMessage.upload_status ? (
    <>
      <button type="button" role="menuitem" className={chatActionMenuButtonClass}
        disabled={selectedActionMessage.upload_status !== "failed"}
        onClick={() => {
          closeMessageActionMenu();
          void handleRetryImageUpload(selectedActionMessage);
        }}><ArrowPathIcon className="h-5 w-5 shrink-0" aria-hidden />{t("chatRetry")}</button>
      <button type="button" role="menuitem" className={`${chatActionMenuButtonClass} text-rose-700`}
        disabled={selectedActionMessage.upload_status !== "failed"}
        onClick={() => void discardFailedImage(selectedActionMessage)}><XMarkIcon className="h-5 w-5 shrink-0" aria-hidden />{t("chatCancelUpload")}</button>
    </>
  ) : (
    <>
      {selectedActionCopyText ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200`}
          onClick={() => {
            void handleCopyMessage(selectedActionMessage);
          }}
        >
          <ClipboardDocumentIcon className="h-5 w-5 shrink-0" aria-hidden />{t("messageCopy")}
        </button>
      ) : null}
      {replyMember?.status === "active" && replyMember.id !== session.member_id &&
        selectedActionMessage.message_type !== "system" && !selectedActionMessage.deleted_at ? (
        <button type="button" role="menuitem" disabled={sending}
          className={`${chatActionMenuButtonClass} text-violet-800 hover:bg-violet-50 focus-visible:ring-violet-200 [overflow-wrap:anywhere]`}
          onClick={() => onReply(replyMember.id)}>
          <LockClosedIcon className="h-5 w-5 shrink-0" aria-hidden />{t("chatPrivateReply", { name: replyMember.nickname })}
        </button>
      ) : null}
      {!selectedActionMessage.recipient_member_id && selectedActionNotification &&
        dismissedImportantIds.has(selectedActionNotification.id) && (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200 [overflow-wrap:anywhere]`}
          onClick={() => {
            closeMessageActionMenu();
            clearLocalNoticeDismissal(selectedActionNotification.id);
          }}
        >
          <BellAlertIcon className="h-5 w-5 shrink-0" aria-hidden />{t("importantRestoreLocal")}
        </button>
  )}
      {selectedActionMessage.recipient_member_id ? null : selectedActionNotification ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200`}
          onClick={() => handleRemoveImportant(selectedActionNotification.id)}
        >
          <BellSlashIcon className="h-5 w-5 shrink-0" aria-hidden />{t("importantUnset")}
        </button>
      ) : !selectedActionMessage.deleted_at ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200`}
          onClick={() => handleAddImportant(selectedActionMessage.id)}
        >
          <BellAlertIcon className="h-5 w-5 shrink-0" aria-hidden />{t("importantSet")}
        </button>
      ) : null}
      {selectedActionMessage.message_type === "image" &&
      selectedActionMessage.image_url &&
      !selectedActionMessage.deleted_at ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200`}
          onClick={() => handleSetMessageImageBackground(selectedActionMessage)}
        >
          <PhotoIcon className="h-5 w-5 shrink-0" aria-hidden />{t("previewSetBackground")}
        </button>
      ) : null}
      {selectedActionMessage.message_type === "image" &&
      selectedActionMessage.image_url &&
      !selectedActionMessage.recipient_member_id &&
      !selectedActionMessage.deleted_at ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200`}
          onClick={() => handleAddMessageToAlbum(selectedActionMessage)}
        >
          <RectangleStackIcon className="h-5 w-5 shrink-0" aria-hidden />{t("albumAdd")}
        </button>
      ) : null}
      {selectedActionMessage.message_type === "audio" &&
      selectedActionMessage.audio_url &&
      !selectedActionMessage.deleted_at ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50 focus-visible:ring-brand-200`}
          onClick={() => handleDownloadAudio(selectedActionMessage)}
        >
          <ArrowDownTrayIcon className="h-5 w-5 shrink-0" aria-hidden />{t("chatDownloadAudio")}
        </button>
      ) : null}
      {selectedActionMessage.message_type !== "system" && !selectedActionMessage.deleted_at && (
        <button type="button" role="menuitem"
          className={`${chatActionMenuButtonClass} text-slate-700 hover:bg-slate-50`}
          onClick={() => showMessageDetails(selectedActionMessage)}>
          <InformationCircleIcon className="h-5 w-5 shrink-0" aria-hidden />{t("chatDetails")}
        </button>
  )}
      {selectedActionMessage.message_type !== "system" &&
      !selectedActionMessage.deleted_at &&
      (selectedActionMessage.sender_member_id === session.member_id ||
        (!selectedActionMessage.recipient_member_id && session.is_admin)) ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-rose-700 hover:bg-rose-50 focus-visible:ring-rose-200`}
          onClick={() => onRecall(selectedActionMessage.id)}
        >
          <ArrowUturnLeftIcon className="h-5 w-5 shrink-0" aria-hidden />{t("importantRecallMessage")}
        </button>
      ) : null}
      {canDeleteSelectedActionCard && selectedActionCard ? (
        <button
          type="button"
          role="menuitem"
          className={`${chatActionMenuButtonClass} text-rose-700 hover:bg-rose-50 focus-visible:ring-rose-200`}
          onClick={() => {
            void handleDeleteAssistantCard(selectedActionCard);
          }}
        >
          <TrashIcon className="h-5 w-5 shrink-0" aria-hidden />{t("assistantDelete")}
        </button>
      ) : null}
    </>
  );
}
