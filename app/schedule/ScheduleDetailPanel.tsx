"use client";

import { ChevronRightIcon, PlusIcon } from "@heroicons/react/24/outline";
import { CalendarDaysIcon, MapPinIcon, LockClosedIcon, MicrophoneIcon } from "@/components/ui/FamilyIcons";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useComposerFit } from "@/components/ui/useComposerFit";
import { navigateMenu } from "@/components/ui/menuNavigation";
import MemberSearch, { matchesMember } from "@/components/ui/MemberSearch";
import AudioBubble from "@/components/AudioBubble";
import LinkifiedText from "@/components/LinkifiedText";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { useLanguage } from "@/components/LanguageProvider";
import { type LocalSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { createGoogleMapUrl } from "@/lib/locationService";
import { useResolvedMedia } from "@/lib/mediaClient";
import { startRecording, type RecordingHandle } from "@/lib/recordingService";
import { canManageScheduleItem, canRespondScheduleAssignment, canSetScheduleItemStatus } from "@/lib/scheduleAssignmentPolicy";
import type { FamilyMember } from "@/types/member";
import type {
  ScheduleItem,
  ScheduleCollaboration,
  ScheduleContextEvent,
  ScheduleContextVisibility,
  ScheduleRecurrenceScope,
  ScheduleReminderStatus,
} from "@/types/schedule";
import {
  type ScheduleFormState,
  LockBadge,
  assigneeResponseLabel,
  responseBadgeClass,
  reminderOffsetLabel,
  itemTypeLabel,
  recurrenceLabel,
  toDateKey,
  formatTime,
  formatDate,
} from "./schedulePresentation";
import ScheduleFields from "./ScheduleFields";

const SCHEDULE_MAX_RECORD_MS = 60_000;

const SCHEDULE_MIN_RECORD_MS = 600;

const SCHEDULE_COMPOSER_ICON_BUTTON_CLASS = "tool-icon-button native-press";

export default function ScheduleDetailPanel({
  item,
  members,
  session,
  busy,
  detailLoading,
  collaboration,
  collaborationLoading,
  contextEvents,
  contextEventsLoading,
  reminderStatus,
  reminderStatusLoading,
  commentText,
  contextVisibility,
  contextRecipientOptions,
  selectedContextRecipient,
  onExitWhisper,
  declineNote,
  showDeclineNote,
  editMode,
  editForm,
  editScope,
  deleteScope,
  t,
  language,
  onClose,
  onCommentTextChange,
  onContextVisibilityChange,
  onContextRecipientChange,
  onDeclineNoteChange,
  onShowDeclineNoteChange,
  onAddComment,
  onAddLocation,
  onAddAudio,
  onDeleteComment,
  onRespondAssignment,
  onEdit,
  onCancelEdit,
  onEditFormChange,
  onEditScopeChange,
  onDeleteScopeChange,
  onSaveEdit,
  onSnoozeReminder,
  onToggle,
  onDelete,
}: {
  item: ScheduleItem;
  members: FamilyMember[];
  session: LocalSession;
  busy: string | null;
  detailLoading: boolean;
  collaboration: ScheduleCollaboration | null;
  collaborationLoading: boolean;
  contextEvents: ScheduleContextEvent[];
  contextEventsLoading: boolean;
  reminderStatus: ScheduleReminderStatus | null;
  reminderStatusLoading: boolean;
  commentText: string;
  contextVisibility: ScheduleContextVisibility;
  contextRecipientOptions: FamilyMember[];
  selectedContextRecipient?: FamilyMember;
  onExitWhisper: () => Promise<void>;
  declineNote: string;
  showDeclineNote: boolean;
  editMode: boolean;
  editForm: ScheduleFormState;
  editScope: ScheduleRecurrenceScope;
  deleteScope: ScheduleRecurrenceScope;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onClose: () => void;
  onCommentTextChange: (value: string) => void;
  onContextVisibilityChange: (value: ScheduleContextVisibility) => void;
  onContextRecipientChange: (value: string) => void;
  onDeclineNoteChange: (value: string) => void;
  onShowDeclineNoteChange: (value: boolean) => void;
  onAddComment: () => void;
  onAddLocation: () => Promise<void>;
  onAddAudio: (blob: Blob, mimeType: string, durationMs: number, signal?: AbortSignal) => Promise<void>;
  onDeleteComment: (commentId: string) => void;
  onRespondAssignment: (response: "accepted" | "declined") => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onEditFormChange: (next: ScheduleFormState) => void;
  onEditScopeChange: (scope: ScheduleRecurrenceScope) => void;
  onDeleteScopeChange: (scope: ScheduleRecurrenceScope) => void;
  onSaveEdit: () => void;
  onSnoozeReminder: (deliveryId: string, minutes: 5 | 10 | 30) => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const detailBodyRef = useRef<HTMLDivElement>(null);
  const commentInputRef = useRef<HTMLTextAreaElement>(null);
  const recordingHandleRef = useRef<RecordingHandle | null>(null);
  const recordingRequestRef = useRef<AbortController | null>(null);
  const recordingPointerHeldRef = useRef(false);
  const recordingTimeoutRef = useRef<number | null>(null);
  const titleId = `schedule-detail-title-${item.id}`;
  const composerOptionsId = `schedule-composer-options-${item.id}`;
  const whisperPickerId = `schedule-composer-whisper-${item.id}`;
  const [composerOptionsOpen, setComposerOptionsOpen] = useState(false);
  const [whisperPickerOpen, setWhisperPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [cancelOnRelease, setCancelOnRelease] = useState(false);
  const voiceOrigin = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const slideCancelRef = useRef(false);
  const pickerMembers = contextRecipientOptions.filter((member) => matchesMember(member.nickname, pickerQuery));
  const [conversationExpanded, setConversationExpanded] = useState(false);
  const [recordingActive, setRecordingActive] = useState(false);
  const [manualRecording, setManualRecording] = useState(false);
  const [finalizingAudio, setFinalizingAudio] = useState(false);
  const micButton = useRef<HTMLButtonElement>(null);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [viewportStyle, setViewportStyle] = useState<CSSProperties>({
    height: "100dvh",
  });
  const detailPanelStyle: CSSProperties = {
    height: "min(92dvh, calc(100% - 1rem))",
    maxHeight: "min(92dvh, calc(100% - 1rem))",
  };
  const canManage = canManageScheduleItem(item, session);
  const canToggle = canSetScheduleItemStatus(item, session);
  const actionCount = (canManage ? 2 : 0) + (canToggle ? 1 : 0);
  const actionGridColumns =
    actionCount === 1
      ? "grid-cols-1"
      : actionCount === 2
        ? "grid-cols-2"
        : "grid-cols-3";
  const isRecurring = Boolean(item.recurrence_group_id);
  const editBusy = busy === `edit:${item.id}`;
  const itemBusy = busy === item.id;
  const responseBusy = busy === `response:${item.id}`;
  const commentBusy = busy === `comment:${item.id}`;
  const response = collaboration?.assignee_response ?? {
    status: "pending",
    responded_at: null,
    note: null,
  };
  const canRespondAssignment = canRespondScheduleAssignment(item, session);
  const canComment = item.status !== "cancelled";
  const canPickWhisper = contextRecipientOptions.length > 0;
  const composerBusy = commentBusy || finalizingAudio;
  useComposerFit(commentInputRef, commentText, !editMode && canComment);
  const recipientUnavailable = contextVisibility === "private" && !selectedContextRecipient;
  const whisperModeLabel = selectedContextRecipient
    ? t("whisperModeLabel", { nickname: selectedContextRecipient.nickname })
    : recipientUnavailable ? t("whisperTargetUnavailable") : null;
  const commentPlaceholder =
    contextVisibility === "private"
      ? selectedContextRecipient
        ? t("scheduleRecordPrivatePlaceholder", {
            nickname: selectedContextRecipient.nickname,
          })
        : t("scheduleRecordPrivate")
      : t("scheduleRecordPlaceholder");
  const sendDisabled =
    composerBusy || recordingActive || whisperPickerOpen || recipientUnavailable || !commentText.trim();
  const recordRows = useMemo(() => contextEvents
    .map((event) => ({
      id: `event:${event.id}`,
      event,
      created_at: event.created_at,
    }))
    .sort((a, b) =>
      a.created_at.localeCompare(b.created_at),
  ), [contextEvents]);
  const deliveries = reminderStatus?.deliveries ?? [];
  const deliveryCounts = deliveries.reduce<Record<string, number>>((acc, delivery) => {
    acc[delivery.status] = (acc[delivery.status] ?? 0) + 1;
    return acc;
  }, {});
  const highlightedDeliveries = deliveries
    .filter((delivery) => delivery.status === "failed" || delivery.status === "gone")
    .slice(0, 3);
  const scheduleTimeRange = `${formatDate(item.starts_at, language)} ${formatTime(
    item.starts_at,
    language,
  )}${
    item.ends_at
      ? ` – ${toDateKey(new Date(item.starts_at)) !== toDateKey(new Date(item.ends_at))
        ? formatDate(item.ends_at, language) + " " : ""}${formatTime(item.ends_at, language)}`
      : ""
  }`;
  const reminderTimeLabel = item.remind_at
    ? `${formatDate(item.remind_at, language)} ${formatTime(item.remind_at, language)}`
    : t("scheduleReminderNone");
  const memberById = useMemo(
    () => new Map(members.map((member) => [member.id, member])),
    [members],
  );

  function clearRecordingTimeout() {
    if (recordingTimeoutRef.current) {
      window.clearTimeout(recordingTimeoutRef.current);
      recordingTimeoutRef.current = null;
    }
  }

  async function stopScheduleRecording(cancel = false) {
    clearRecordingTimeout();
    voiceOrigin.current = null;
    if (manualRecording) requestAnimationFrame(() => micButton.current?.focus({ preventScroll: true }));
    setManualRecording(false);
    recordingPointerHeldRef.current = false;
    const handle = recordingHandleRef.current;
    const controller = recordingRequestRef.current;
    if (cancel || !handle) {
      controller?.abort();
      recordingRequestRef.current = null;
      recordingHandleRef.current = null;
      handle?.cancel();
      setRecordingActive(false);
      return;
    }
    recordingHandleRef.current = null;
    setRecordingActive(false);
    setFinalizingAudio(true);

    try {
      const result = await handle.stop();
      if (controller?.signal.aborted || recordingRequestRef.current !== controller) return;
      if (result.durationMs < SCHEDULE_MIN_RECORD_MS) {
        setComposerNotice(t("inputRecordingTooShort"));
        return;
      }
      await onAddAudio(result.blob, result.mimeType, result.durationMs, controller?.signal);
    } catch (err) {
      if (controller?.signal.aborted || recordingRequestRef.current !== controller) return;
      setComposerNotice(humanizeError(err, language) || t("inputAudioSendFailed"));
    } finally {
      if (recordingRequestRef.current === controller) {
        recordingRequestRef.current = null;
        setFinalizingAudio(false);
      }
    }
  }

  async function startScheduleRecording(event?: PointerEvent<HTMLButtonElement>) {
    if (composerBusy || recordingActive || recordingRequestRef.current || recipientUnavailable) return;
    if (event && (event.button !== 0 || event.isPrimary === false)) return;
    event?.preventDefault();
    const controller = new AbortController();
    recordingRequestRef.current = controller;
    const target = event?.currentTarget;
    const pointerId = event?.pointerId;
    recordingPointerHeldRef.current = true;
    voiceOrigin.current = event ? { x: event.clientX, y: event.clientY, pointer: event.pointerId } : null;
    slideCancelRef.current = false;
    setCancelOnRelease(false);
    setComposerNotice(null);
    setComposerOptionsOpen(false);
    setWhisperPickerOpen(false);

    try {
      const handle = await startRecording(controller.signal);
      if (controller.signal.aborted || recordingRequestRef.current !== controller || !recordingPointerHeldRef.current) {
        if (recordingRequestRef.current === controller) {
          recordingRequestRef.current = null;
          controller.abort();
        }
        handle.cancel();
        return;
      }
      recordingHandleRef.current = handle;
      setRecordingActive(true);
      setManualRecording(!event);
      try {
        if (target && pointerId !== undefined) target.setPointerCapture?.(pointerId);
      } catch {
        // Pointer may have ended while the browser permission prompt was open.
      }
      recordingTimeoutRef.current = window.setTimeout(() => {
        if (!event) setComposerNotice(t("inputVoiceCancelled"));
        void stopScheduleRecording(!event || slideCancelRef.current);
      }, SCHEDULE_MAX_RECORD_MS);
    } catch (err) {
      if (!controller.signal.aborted && recordingRequestRef.current === controller) {
        recordingRequestRef.current = null;
        recordingPointerHeldRef.current = false;
        voiceOrigin.current = null;
        setComposerNotice(
          humanizeError(err, language) ||
            t("inputRecordStartError", {
              message: err instanceof Error ? err.message : t("commonUnknownMember"),
            }),
        );
      }
    }
  }

  function movedAway(event: PointerEvent<HTMLButtonElement>) {
    const start = voiceOrigin.current;
    return !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 54;
  }

  function handleVoicePointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (!recordingPointerHeldRef.current || voiceOrigin.current?.pointer !== event.pointerId) return;
    slideCancelRef.current = movedAway(event);
    setCancelOnRelease(slideCancelRef.current);
  }

  function handleVoicePointerUp(event: PointerEvent<HTMLButtonElement>) {
    if (!recordingPointerHeldRef.current || voiceOrigin.current?.pointer !== event.pointerId) return;
    event.preventDefault();
    const cancel = movedAway(event);
    recordingPointerHeldRef.current = false;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (cancel) setComposerNotice(t("inputVoiceCancelled"));
    void stopScheduleRecording(cancel);
  }

  function handleVoicePointerCancel(event: PointerEvent<HTMLButtonElement>) {
    if (!recordingPointerHeldRef.current || voiceOrigin.current?.pointer !== event.pointerId) return;
    setComposerNotice(t("inputVoiceCancelled"));
    void stopScheduleRecording(true);
  }

  function openRecipients() {
    if (recordingRequestRef.current || composerBusy || !canPickWhisper) return;
    setPickerQuery("");
    setComposerOptionsOpen(false);
    setWhisperPickerOpen(true);
  }

  function pickRecipient(member: FamilyMember) {
    if (recordingRequestRef.current || composerBusy) return;
    if (commentText && selectedContextRecipient && member.id !== selectedContextRecipient.id) {
      if (!window.confirm(t("chatSwitchDraft", { name: member.nickname }))) return;
      onCommentTextChange("");
    }
    onContextRecipientChange(member.id);
    onContextVisibilityChange("private");
    setComposerOptionsOpen(false);
    setWhisperPickerOpen(false);
    commentInputRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    setComposerOptionsOpen(false);
    setWhisperPickerOpen(false);
    setConversationExpanded(false);
    setComposerNotice(null);
    setFinalizingAudio(false);
    setManualRecording(false);
    setRecordingActive(false);
  }, [item.id]);

  useEffect(() => {
    return () => {
      recordingRequestRef.current?.abort();
      recordingRequestRef.current = null;
      if (recordingTimeoutRef.current) {
        window.clearTimeout(recordingTimeoutRef.current);
        recordingTimeoutRef.current = null;
      }
      recordingPointerHeldRef.current = false;
      recordingHandleRef.current?.cancel();
      recordingHandleRef.current = null;
    };
  }, [item.id]);

  useEffect(() => {
    const visualViewport = window.visualViewport;
    let frame = 0;
    function cancelForPrivacy() {
      if (!recordingRequestRef.current) return;
      if (!recordingHandleRef.current && !recordingPointerHeldRef.current && !recipientUnavailable) return;
      recordingRequestRef.current.abort();
      recordingRequestRef.current = null;
      recordingPointerHeldRef.current = false;
      recordingHandleRef.current?.cancel();
      recordingHandleRef.current = null;
      if (recordingTimeoutRef.current) {
        window.clearTimeout(recordingTimeoutRef.current);
        recordingTimeoutRef.current = null;
      }
      setRecordingActive(false);
      setFinalizingAudio(false);
      setManualRecording(false);
      setComposerNotice(t(recipientUnavailable ? "whisperTargetUnavailable" : "inputRecordingBackgroundStopped"));
    }
    if (recipientUnavailable) cancelForPrivacy();
    const onVisibility = () => {
      if (document.visibilityState !== "visible") cancelForPrivacy();
    };
    const onViewportChange = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        cancelForPrivacy();
      });
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", cancelForPrivacy);
    window.addEventListener("pagehide", cancelForPrivacy);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("orientationchange", onViewportChange);
    visualViewport?.addEventListener("resize", onViewportChange);
    visualViewport?.addEventListener("scroll", onViewportChange);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", cancelForPrivacy);
      window.removeEventListener("pagehide", cancelForPrivacy);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("orientationchange", onViewportChange);
      visualViewport?.removeEventListener("resize", onViewportChange);
      visualViewport?.removeEventListener("scroll", onViewportChange);
    };
  }, [t, recipientUnavailable]);

  useEffect(() => {
    const visualViewport = window.visualViewport;

    function updateViewport() {
      if (!visualViewport) {
        setViewportStyle({ height: "100dvh" });
        return;
      }

      setViewportStyle({
        height: `${visualViewport.height}px`,
        transform: `translateY(${visualViewport.offsetTop}px)`,
      });
    }

    updateViewport();
    visualViewport?.addEventListener("resize", updateViewport);
    visualViewport?.addEventListener("scroll", updateViewport);
    window.addEventListener("resize", updateViewport);
    window.addEventListener("orientationchange", updateViewport);
    return () => {
      visualViewport?.removeEventListener("resize", updateViewport);
      visualViewport?.removeEventListener("scroll", updateViewport);
      window.removeEventListener("resize", updateViewport);
      window.removeEventListener("orientationchange", updateViewport);
    };
  }, []);

  // Mobile keyboards can shrink the viewport after the browser has already
  // scrolled the focused field into view. Move only the drawer's scroll body.
  useLayoutEffect(() => {
    const body = detailBodyRef.current;
    const field = commentInputRef.current;
    if (!body || !field || conversationExpanded) return;
    const revealField = () => {
      if (document.activeElement !== field) return;
      const bounds = body.getBoundingClientRect();
      const row = field.getBoundingClientRect();
      const gap = 12;
      if (row.bottom > bounds.bottom - gap) {
        body.scrollTop += row.bottom - bounds.bottom + gap;
      } else if (row.top < bounds.top + gap) {
        body.scrollTop += row.top - bounds.top - gap;
      }
    };
    revealField();
    // Wrapping a draft can grow the field without a viewport resize.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealField);
    observer.observe(field);
    return () => observer.disconnect();
  }, [viewportStyle.height, conversationExpanded, whisperModeLabel, editMode]);

  useLayoutEffect(() => {
    const restoreTarget =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      if (restoreTarget?.isConnected) {
        restoreTarget.focus({ preventScroll: true });
      } else if (restoreTarget?.dataset.personalEvent) {
        // An event may have moved to Recently completed or left the summary.
        const selector = '[data-personal-event="' + CSS.escape(restoreTarget.dataset.personalEvent) + '"]';
        const target = document.querySelector<HTMLButtonElement>(selector) ??
          document.querySelector<HTMLButtonElement>('.schedule-page .view-switch [aria-pressed="true"]');
        target?.focus();
      }
    };
  }, [item.id]);

  useEffect(() => {
    if (composerOptionsOpen) {
      document.getElementById(composerOptionsId)?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    }
  }, [composerOptionsId, composerOptionsOpen]);

  useEffect(() => {
    if (!whisperPickerOpen) return;
    document.getElementById(whisperPickerId)?.querySelector("button")?.focus({ preventScroll: true });
  }, [whisperPickerId, whisperPickerOpen]);

  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (recordingPointerHeldRef.current) {
        void stopScheduleRecording(true);
        setComposerNotice(t("inputVoiceCancelled"));
        return;
      }
      if (whisperPickerOpen || composerOptionsOpen) {
        setWhisperPickerOpen(false);
        setComposerOptionsOpen(false);
        commentInputRef.current?.focus();
        return;
      }
      if (editMode) {
        onCancelEdit();
        return;
      }
      onClose();
      return;
    }

    if (event.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;

    const focusable = getFocusableElements(panel);
    if (focusable.length === 0) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
      return;
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  return (
    <div
      className="fixed inset-x-0 top-0 z-50 flex items-end overflow-hidden bg-slate-950/35 px-0 sm:items-center sm:px-6"
      style={viewportStyle}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handlePanelKeyDown}
        className="flex w-full flex-col overflow-hidden rounded-t-3xl bg-canvas shadow-lg focus:outline-none sm:mx-auto sm:max-w-2xl sm:rounded-3xl"
        style={detailPanelStyle}
      >
        <div className="shrink-0 p-4 pb-3 sm:p-5 sm:pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-wide text-brand-700">
              {t("scheduleDetail")}
            </p>
            <h2
              id={titleId}
              className="mt-1 max-h-[20dvh] overflow-y-auto text-xl font-bold text-ink [overflow-wrap:anywhere]"
            >
              {item.title}
            </h2>
          </div>
          {!editMode ? (
            <button
              ref={closeButtonRef}
              type="button"
              className="btn-ghost shrink-0 px-3"
              onClick={onClose}
            >
              {t("commonCancel")}
            </button>
          ) : null}
        </div>

        {detailLoading ? (
          <div className="mb-3 rounded-2xl bg-white p-3 text-sm text-slate-500 ring-1 ring-slate-100">
            {t("commonLoading")}
          </div>
        ) : null}
        </div>

        {editMode ? (
          <div className="flex flex-col gap-3 overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-5">
            <ScheduleFields
              currentMemberId={session.member_id}
              editing
              disabled={editBusy}
              form={editForm}
              members={members}
              t={t}
              onChange={onEditFormChange}
            />
            {isRecurring ? (
              <ScopeSelect
                label={t("scheduleEditScope")}
                value={editScope}
                t={t}
                description={t("scheduleEditScopeHelp")}
                onChange={onEditScopeChange}
              />
            ) : null}
            <div className="schedule-form-actions">
              <button
                type="button"
                className="btn-ghost"
                disabled={editBusy}
                onClick={onCancelEdit}
              >
                {t("commonCancel")}
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={editBusy}
                onClick={onSaveEdit}
              >
                {editBusy ? t("commonLoading") : t("scheduleSaveChanges")}
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={detailBodyRef}
            className={`flex min-h-0 flex-1 flex-col gap-2 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-5 ${
              conversationExpanded ? "overflow-hidden" : "overflow-y-auto"
            }`}
          >
            <div
              className={
                conversationExpanded
                  ? "hidden"
                  : "shrink-0 rounded-2xl bg-white p-3 text-sm text-slate-700 ring-1 ring-slate-100"
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <CalendarDaysIcon className="h-7 w-7" aria-hidden="true" />
                  <span className="sr-only">{t("scheduleStartTime")}</span>
                  <time dateTime={item.starts_at} className="text-lg font-bold leading-6 tabular-nums text-ink">
                    {scheduleTimeRange}
                  </time>
                </div>
                <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800">
                  <span className="sr-only">{t("scheduleStatus")} </span>
                  {item.status === "done" ? t("scheduleStatusDone") : t("scheduleStatusActive")}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 items-start gap-x-3 gap-y-2 border-t border-stone-100 pt-2 sm:grid-cols-4">
                <DetailFact label={t("scheduleAssignee")} value={item.assignee_nickname} />
                <DetailFact label={t("scheduleType")} value={itemTypeLabel(item.item_type, t)} />
                <DetailFact label={t("scheduleVisibility")} privateItem={item.visibility === "private"}
                  value={t(item.visibility === "private" ? "scheduleVisibilityPrivate" : "scheduleVisibilityFamily")} />
                <DetailFact label={t("scheduleRepeat")} value={recurrenceLabel(item.recurrence_rule ?? "none", t)} />
              </dl>
            </div>

            {item.note && !conversationExpanded ? (
              <details className="group shrink-0 rounded-2xl bg-white px-3 text-sm text-slate-700">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 font-semibold text-ink">
                  <span className="shrink-0">{t("scheduleNote")}</span>
                  <span aria-hidden="true" className="min-w-0 flex-1 truncate font-normal text-slate-600 group-open:invisible">{item.note}</span>
                  <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-600 group-open:rotate-90" />
                </summary>
                <p className="max-h-32 overflow-y-auto whitespace-pre-wrap pb-3 leading-6 [overflow-wrap:anywhere]">
                  {item.note}
                </p>
              </details>
            ) : null}

            <details
              className={
                conversationExpanded
                  ? "hidden"
                  : "group shrink-0 rounded-2xl bg-white px-3"
              }
            >
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-slate-900">
                  {t("scheduleReminderStatus")}
                </span>
                <span className="ml-auto text-right text-sm tabular-nums text-slate-600">
                  <span className="sr-only">{t("scheduleReminder")} </span>
                  {reminderTimeLabel}
                </span>
                {reminderStatusLoading ? (
                  <span className="text-xs text-slate-600">
                    {t("commonLoading")}
                  </span>
                ) : deliveries.length ? (
                  <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-100">
                    {t("scheduleReminderDeliveryCount", {
                      count: deliveries.length,
                    })}
                  </span>
                ) : null}
                <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-600 group-open:rotate-90" />
              </summary>
              {!reminderStatus?.configured && !item.remind_at ? (
                <p className="mt-2 rounded-2xl bg-slate-50 p-3 text-sm text-slate-500">
                  {t("scheduleReminderNotSet")}
                </p>
              ) : (
                <div className="mt-2 max-h-[28dvh] space-y-2 overflow-y-auto pr-1">
                  <div className="rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-100">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {t("scheduleReminderWillSendAt")}
                      </span>
                      {reminderStatus?.rules?.length ? (
                        reminderStatus.rules.map((offset) => (
                          <span
                            key={offset}
                            className="rounded-full bg-white/70 px-2 py-1 text-xs font-semibold text-amber-800"
                          >
                            {reminderOffsetLabel(offset, t)}
                          </span>
                        ))
                      ) : item.remind_at ? (
                        <span className="text-xs font-semibold">
                          {formatDate(item.remind_at, language)}{" "}
                          {formatTime(item.remind_at, language)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <ReminderDeliveryCard
                    delivery={reminderStatus?.current_member_delivery ?? null}
                    t={t}
                    language={language}
                    canSnooze={item.status === "active"}
                    busy={busy}
                    onSnooze={onSnoozeReminder}
                  />
                  {(reminderStatus?.deliveries.length ?? 0) > 1 ? (
                    <div className="rounded-2xl bg-slate-50 p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-slate-900">
                          {t("scheduleReminderDeliveryMembers")}
                        </h4>
                        <span className="text-xs text-slate-400">
                          {deliveries.length}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          "pending",
                          "processing",
                          "sent",
                          "failed",
                          "gone",
                          "skipped",
                        ].map((status) =>
                          deliveryCounts[status] ? (
                            <span
                              key={status}
                              className="rounded-full bg-white px-2 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-100"
                            >
                              {reminderDeliveryLabel(status, t)} {deliveryCounts[status]}
                            </span>
                          ) : null,
                        )}
                      </div>
                      {highlightedDeliveries.length ? (
                        <div className="mt-2 grid gap-1.5">
                          {highlightedDeliveries.map((delivery) => (
                            <ReminderDeliveryCard
                              key={delivery.id}
                              delivery={delivery}
                              t={t}
                              language={language}
                              compact
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            </details>

            <section
              className={`flex flex-col overflow-hidden rounded-[18px] bg-white ${
                conversationExpanded ? "min-h-0 flex-1" : "grow shrink-0"
              }`}
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-100 bg-white px-3 py-1.5">
                <h3 className="text-base font-semibold text-slate-900">
                  {t("scheduleConversation")}
                </h3>
                <div className="flex shrink-0 items-center gap-2">
                  {collaborationLoading ? (
                    <span className="text-xs text-slate-400">
                      {t("commonLoading")}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    aria-expanded={conversationExpanded}
                    className="native-press inline-flex h-11 w-11 items-center justify-center rounded-full bg-stone-50 text-slate-700 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                    aria-label={
                      conversationExpanded
                        ? t("scheduleConversationCollapse")
                        : t("scheduleConversationExpand")
                    }
                    title={
                      conversationExpanded
                        ? t("scheduleConversationCollapse")
                        : t("scheduleConversationExpand")
                    }
                    onClick={() =>
                      setConversationExpanded((expanded) => !expanded)
                    }
                  >
                    {conversationExpanded ? (
                      <svg
                        aria-hidden="true"
                        width="17"
                        height="17"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M8 3v5H3" />
                        <path d="M16 3v5h5" />
                        <path d="M8 21v-5H3" />
                        <path d="M16 21v-5h5" />
                      </svg>
                    ) : (
                      <svg
                        aria-hidden="true"
                        width="17"
                        height="17"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M15 3h6v6" />
                        <path d="M9 21H3v-6" />
                        <path d="M21 3l-7 7" />
                        <path d="M3 21l7-7" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {contextEventsLoading ? (
                  <div className="mx-3 my-3 flex min-h-40 flex-1 items-center justify-center rounded-[22px] bg-slate-50 text-sm text-slate-500 ring-1 ring-slate-100">
                    {t("commonLoading")}
                  </div>
                ) : (
                  <div
                    className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 ${
                      conversationExpanded
                        ? "[&>*:first-child]:mt-auto"
                        : "min-h-[min(11rem,34dvh)] max-h-[42dvh]"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <ScheduleConversationAvatar label="家" tone="keeper" />
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:max-w-lg">
                        <div className="flex max-w-full min-w-0 items-center gap-1.5 text-[11px] leading-4 text-slate-500">
                          <span className="max-w-full truncate font-medium text-slate-700">
                            {t("keeperName")}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="shrink-0">
                            {t("scheduleAssigneeResponse")}
                          </span>
                        </div>
                        <div className="w-full max-w-full rounded-[22px] rounded-bl-md bg-slate-50 px-3.5 py-3 text-sm text-slate-800 ring-1 ring-slate-100">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
                              {item.assignee_nickname}
                            </span>
                            <span className={responseBadgeClass(response.status)}>
                              {assigneeResponseLabel(response.status, t)}
                            </span>
                          </div>
                          {conversationExpanded && (
                            <>
                              <p className="mt-2 break-words text-xs leading-5 text-slate-600">
                                {itemTypeLabel(item.item_type, t)} · {t("scheduleStartTime")} {scheduleTimeRange}
                              </p>
                              {item.note && (
                                <p className="mt-1 whitespace-pre-wrap text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">
                                  {item.note}
                                </p>
                              )}
                            </>
                          )}
                          {response.note ? (
                            <p className="mt-2 whitespace-pre-wrap break-words rounded-2xl bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600">
                              {response.note}
                            </p>
                          ) : null}
                          {canRespondAssignment && item.status === "active" ? (
                            <div className="mt-3 flex flex-col gap-2">
                              {showDeclineNote ? (
                                <textarea
                                  className="field min-h-20 resize-none"
                                  value={declineNote}
                                  maxLength={300}
                                  placeholder={t("scheduleDeclineReason")}
                                  onChange={(event) =>
                                    onDeclineNoteChange(event.target.value)
                                  }
                                />
                              ) : null}
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  className="btn-secondary min-w-0 px-3"
                                  disabled={responseBusy}
                                  onClick={() => onRespondAssignment("accepted")}
                                >
                                  {t("scheduleAcceptAssignment")}
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost min-w-0 px-3 !text-rose-700 hover:bg-rose-50"
                                  disabled={responseBusy}
                                  onClick={() => {
                                    if (!showDeclineNote) {
                                      onShowDeclineNoteChange(true);
                                      return;
                                    }
                                    onRespondAssignment("declined");
                                  }}
                                >
                                  {t("scheduleDeclineAssignment")}
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {recordRows.length ? (
                      recordRows.map((row) => {
                      const event = row.event;
                      const senderMemberId = event.sender_member_id ?? null;
                      const isMine = senderMemberId === session.member_id;
                      const isSystem = isScheduleTimelineSystemEvent(event);
                      const nickname = event.sender_nickname ?? t("keeperName");
                      const createdAt = event.created_at ?? row.created_at;
                      const text = isSystem
                        ? scheduleTimelineFallback(event, t)
                        : event.text_content ?? scheduleTimelineFallback(event, t);
                      const isPrivate = event.visibility === "private";
                      const senderMember = senderMemberId
                        ? memberById.get(senderMemberId) ?? null
                        : null;
                      const isAudioRecord =
                        event.event_type === "audio" && Boolean(event.audio_url);
                      const isLocationRecord = event.event_type === "location";
                      const avatarLabel = (isMine ? t("membersMe") : nickname).slice(0, 1);
                      const canDeleteRecord =
                        isMine && ["text", "audio", "location"].includes(event.event_type);
                      if (isSystem) {
                        return (
                          <div key={row.id} className="flex justify-start pl-11 pr-3">
                            <div className="max-w-[90%] rounded-2xl bg-slate-50 px-3 py-1.5 text-left text-[11px] font-medium text-slate-500 ring-1 ring-slate-100">
                              <span className="break-words">{text}</span>
                              <span className="ml-1 text-slate-400">
                                {formatTime(createdAt, language)}
                              </span>
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div key={row.id}>
                          <div
                            className={`mb-1 flex items-center gap-1 text-[11px] text-slate-500 ${
                              isMine ? "justify-end pr-11" : "pl-11"
                            }`}
                          >
                            <span className="max-w-28 truncate">
                              {isMine ? t("membersMe") : nickname}
                            </span>
                            <span aria-hidden="true">/</span>
                            <span>{formatTime(createdAt, language)}</span>
                            {canDeleteRecord ? (
                              <>
                                <span aria-hidden="true">/</span>
                                <button
                                  type="button"
                                  className="font-semibold text-slate-400 hover:text-rose-500 disabled:opacity-50"
                                  disabled={busy === `comment-delete:${event.id}`}
                                  onClick={() => onDeleteComment(event.id)}
                                >
                                  {t("scheduleDelete")}
                                </button>
                              </>
                            ) : null}
                          </div>
                          <div
                            className={`flex items-end gap-2 ${
                              isMine ? "justify-end" : "justify-start"
                            }`}
                          >
                            {!isMine ? (
                              <ScheduleConversationAvatar
                                label={avatarLabel}
                                session={session}
                                avatarRef={senderMember?.avatar_url ?? null}
                                tone={
                                  event.sender_type === "keeper"
                                    ? "keeper"
                                    : "member"
                                }
                              />
                            ) : null}
                            <div
                              className={
                                isAudioRecord
                                  ? "max-w-[78%]"
                                  : `max-w-[78%] rounded-[20px] px-3.5 py-2.5 text-sm shadow-sm ${
                                      isMine
                                        ? "rounded-br-md bg-brand-600 text-white ring-1 ring-white/20"
                                        : event.sender_type === "keeper"
                                          ? "rounded-bl-md bg-white/95 text-slate-800 ring-1 ring-brand-100/80"
                                          : "rounded-bl-md bg-white/95 text-slate-800 ring-1 ring-white/80"
                                    }`
                              }
                            >
                              {isPrivate ? (
                                <div
                                  className={`mb-1 inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                    isMine && !isAudioRecord
                                      ? "bg-white/20 text-white"
                                      : "bg-violet-100 text-violet-700"
                                  }`}
                                >
                                  {t("messageWhisperLabel")}
                                </div>
                              ) : null}
                              {isPrivate && isMine && event.recipient_nickname ? (
                                <p
                                  className={`mb-1 text-[11px] ${
                                    isAudioRecord
                                      ? "text-violet-600"
                                      : "text-white/80"
                                  }`}
                                >
                                  {t("messageWhisperTo", {
                                    nickname: event.recipient_nickname,
                                  })}
                                </p>
                              ) : null}
                              {isAudioRecord ? (
                                <ScheduleContextAudioBubble
                                  session={session}
                                  event={event}
                                  isMine={isMine}
                                />
                              ) : isLocationRecord ? (
                                <ScheduleLocationBubble
                                  event={event}
                                  isMine={isMine}
                                  t={t}
                                />
                              ) : (
                                <p className="whitespace-pre-wrap break-words leading-6">
                                  <LinkifiedText
                                    text={text}
                                    linkClassName={
                                      isMine
                                        ? "text-white decoration-white/60 hover:decoration-white"
                                        : "text-brand-600 decoration-brand-300 hover:decoration-brand-500"
                                    }
                                  />
                                </p>
                              )}
                            </div>
                            {isMine ? (
                              <ScheduleConversationAvatar
                                label={avatarLabel}
                                session={session}
                                avatarRef={senderMember?.avatar_url ?? null}
                                tone="mine"
                              />
                            ) : null}
                          </div>
                        </div>
                      );
                      })
                    ) : (
                      <div className="flex flex-1 items-center justify-center px-2">
                        <div className="text-center text-sm leading-5 text-slate-600">
                          {t("scheduleConversationEmpty")}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {canComment ? (
                  <div className="relative z-20 shrink-0 overflow-visible border-t border-slate-100 bg-white px-3 py-2 sm:px-4">
                    {composerOptionsOpen ? (
                      <div
                        id={composerOptionsId}
                        onKeyDown={navigateMenu}
                        className="chat-input-actions-popover native-scroll schedule-attachment-menu"
                        role="menu"
                        aria-label={t("scheduleRecordOptions")}
                      >
                        <button
                          type="button"
                          className={SCHEDULE_COMPOSER_ICON_BUTTON_CLASS}
                          aria-label={t("inputSendLocation")}
                          title={t("inputSendLocation")}
                          role="menuitem"
                          disabled={composerBusy || recordingActive || recipientUnavailable}
                          onClick={() => {
                            setComposerOptionsOpen(false);
                            setWhisperPickerOpen(false);
                            void onAddLocation();
                          }}
                        ><MapPinIcon className="h-7 w-7" aria-hidden="true" />{t("chatToolLocation")}</button>
                        <button
                          type="button"
                          className={SCHEDULE_COMPOSER_ICON_BUTTON_CLASS}
                          aria-label={t("inputWhisper")}
                          title={
                            canPickWhisper
                              ? t("inputWhisper")
                              : t("inputWhisperNoMembers")
                          }
                          role="menuitem"
                          aria-haspopup="dialog"
                          aria-expanded={whisperPickerOpen}
                          aria-controls={
                            whisperPickerOpen ? whisperPickerId : undefined
                          }
                          disabled={
                            composerBusy || recordingActive || !canPickWhisper
                          }
                          onClick={openRecipients}
                        ><LockClosedIcon className="h-7 w-7" aria-hidden="true" />{t("inputWhisper")}</button>
                      </div>
                    ) : null}
                    {whisperPickerOpen ? (
                      <div
                        id={whisperPickerId}
                        className="chat-input-whisper-popover"
                        style={{ maxHeight: `min(20rem, calc(${viewportStyle.height} * 0.48))` }}
                        role="dialog"
                        aria-label={t("inputWhisperPick")}
                      >
                        <div className="flex items-center gap-2 border-b border-violet-50 px-3 py-2 text-sm font-semibold text-violet-800">
                          <LockClosedIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                          <span>{t("inputWhisperPick")}</span>
                        </div>
                        <div className="native-scroll min-h-0 flex-1 overflow-y-auto p-2">
                          {(contextRecipientOptions.length > 5 || pickerQuery) && (
                            <MemberSearch value={pickerQuery} onChange={setPickerQuery} />
                          )}
                          {!pickerMembers.length && <p className="p-2 text-sm text-slate-600" role="status">{t("chatNoPerson")}</p>}
                          {pickerMembers.map((member) => (
                            <button
                              key={member.id}
                              type="button"
                              className="flex min-h-11 w-full items-center gap-2 rounded-[14px] px-2 text-left text-sm text-slate-700 transition hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-200"
                              aria-pressed={member.id === selectedContextRecipient?.id}
                              onClick={() => pickRecipient(member)}
                            >
                              <ScheduleConversationAvatar
                                label={member.nickname.slice(0, 1)}
                                session={session}
                                avatarRef={member.avatar_url}
                              />
                              <span className="min-w-0 flex-1 break-words font-semibold [overflow-wrap:anywhere]">
                                {member.nickname}
                              </span>
                              {member.id === selectedContextRecipient?.id ? (
                                <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">
                                  {t("inputWhisperCurrent")}
                                </span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="w-full border-t border-slate-100 px-3 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-200"
                          onClick={() => {
                            setWhisperPickerOpen(false);
                            commentInputRef.current?.focus({ preventScroll: true });
                          }}
                        >
                          {t("commonCancel")}
                        </button>
                      </div>
                    ) : null}
                    {whisperModeLabel ? (
                      <div className="mb-2 flex items-center gap-1 rounded-2xl bg-violet-50 px-2 text-sm font-semibold text-violet-900 ring-1 ring-violet-100">
                        <span role="status" className="min-w-0 flex-1 break-words py-1 [overflow-wrap:anywhere]">
                          {whisperModeLabel}
                        </span>
                        {canPickWhisper && (recipientUnavailable || contextRecipientOptions.length > 1) ? (
                          <button
                            type="button"
                            className="min-h-11 min-w-11 rounded-xl px-1 text-violet-800"
                            disabled={composerBusy || recordingActive}
                            onClick={openRecipients}
                          >
                            {t(recipientUnavailable ? "whisperReselect" : "chatChangeRecipient")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="min-h-11 min-w-11 shrink-0 rounded-xl px-1 text-violet-800 hover:underline"
                          disabled={composerBusy || recordingActive}
                          onClick={() => {
                            if (recordingRequestRef.current) return;
                            setComposerOptionsOpen(false);
                            setWhisperPickerOpen(false);
                            void onExitWhisper();
                          }}
                        >
                          {t("whisperExit")}
                        </button>
                      </div>
                    ) : null}
                    {recordingActive || composerNotice ? (
                      <div
                        className={`mb-2 rounded-2xl px-3 py-2 text-xs font-semibold ring-1 ${
                          recordingActive
                            ? "bg-brand-50 text-brand-700 ring-brand-100"
                            : "bg-rose-50 text-rose-700 ring-rose-100"
                        }`}
                      >
                        <span role="status">{recordingActive
                          ? t(manualRecording ? "voiceManualHint" : cancelOnRelease ? "inputRecordingReleaseCancel" : "inputRecordingHoldHint")
                          : composerNotice}</span>
                        {recordingActive && manualRecording && (
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <button type="button" autoFocus className="btn-secondary"
                              onClick={() => void stopScheduleRecording(true)}>{t("commonCancel")}</button>
                            <button type="button" className="btn-primary chat-compose-send" data-private={contextVisibility === "private"}
                              disabled={recipientUnavailable} onClick={() => void stopScheduleRecording()}>{t("commonSend")}</button>
                          </div>
                        )}
                      </div>
                    ) : null}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className={`${SCHEDULE_COMPOSER_ICON_BUTTON_CLASS} ${
                          composerOptionsOpen || contextVisibility === "private"
                            ? "ring-2 ring-brand-200"
                            : ""
                        }`}
                        aria-label={t("scheduleRecordOptions")}
                        title={t("scheduleRecordOptions")}
                        aria-haspopup="menu"
                        aria-expanded={composerOptionsOpen}
                        aria-controls={
                          composerOptionsOpen ? composerOptionsId : undefined
                        }
                        disabled={composerBusy || recordingActive}
                        onClick={() => {
                          setComposerNotice(null);
                          setWhisperPickerOpen(false);
                          setComposerOptionsOpen((open) => !open);
                        }}
                      ><PlusIcon className="tool-icon" aria-hidden="true" /></button>
                      <button
                        type="button"
                        className={`${SCHEDULE_COMPOSER_ICON_BUTTON_CLASS} ${
                          recordingActive ? "ring-2 ring-brand-300" : ""
                        }`}
                        aria-label={
                          recordingActive
                            ? t("inputStopRecording")
                            : t("inputRecordVoice")
                        }
                        title={
                          recordingActive
                            ? t("inputStopRecording")
                            : t("inputRecordVoice")
                        }
                        ref={micButton}
                        disabled={composerBusy || recipientUnavailable || whisperPickerOpen || manualRecording}
                        onPointerDown={(event) => void startScheduleRecording(event)}
                        onContextMenu={(event) => event.preventDefault()}
                        onClick={(event) => { if (event.detail === 0) void startScheduleRecording(); }}
                        style={{ touchAction: "none" }}
                        onPointerUp={handleVoicePointerUp}
                        onPointerMove={handleVoicePointerMove}
                        onPointerCancel={handleVoicePointerCancel}
                        onLostPointerCapture={handleVoicePointerCancel}
                        onPointerLeave={handleVoicePointerCancel}
                      ><MicrophoneIcon className="h-8 w-8" aria-hidden="true" /></button>
                      <textarea
                        ref={commentInputRef}
                        className="field chat-compose-field flex-1 resize-none"
                        data-private={contextVisibility === "private"}
                        value={commentText}
                        autoComplete="off"
                        spellCheck={contextVisibility === "private" ? false : undefined}
                        readOnly={recipientUnavailable}
                        maxLength={300}
                        rows={1}
                        aria-label={commentPlaceholder}
                        placeholder={commentPlaceholder}
                        style={{ fontSize: 16 }}
                        onChange={(event) =>
                          onCommentTextChange(event.target.value)
                        }
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            if (!sendDisabled) {
                              setComposerOptionsOpen(false);
                              setWhisperPickerOpen(false);
                              onAddComment();
                            }
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn-primary native-press chat-compose-send"
                        data-private={contextVisibility === "private"}
                        disabled={sendDisabled}
                        aria-busy={composerBusy}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setComposerOptionsOpen(false);
                          setWhisperPickerOpen(false);
                          onAddComment();
                        }}
                      >
                        {commentBusy ? t("commonLoading") : t("commonSend")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

            </section>

            {isRecurring && canManage && !conversationExpanded ? (
              <div className="shrink-0">
                <ScopeSelect
                  label={t("scheduleDeleteScope")}
                  value={deleteScope}
                  t={t}
                  onChange={onDeleteScopeChange}
                />
              </div>
            ) : null}

            {actionCount > 0 && !conversationExpanded ? (
              <div className={`grid shrink-0 gap-2 ${actionGridColumns}`}>
                {canManage ? (
                  <button type="button" className="btn-secondary" onClick={onEdit}>
                    {t("scheduleEdit")}
                  </button>
                ) : null}
                {canToggle ? (
                  <button
                    type="button"
                    className="btn-secondary aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                    aria-disabled={itemBusy}
                    onClick={() => { if (!itemBusy) onToggle(); }}
                  >
                    {item.status === "done"
                      ? t("scheduleRestore")
                      : t("scheduleDone")}
                  </button>
                ) : null}
                {canManage ? (
                  <button
                    type="button"
                    className="btn-ghost !text-rose-700 hover:bg-rose-50"
                    disabled={itemBusy}
                    onClick={onDelete}
                  >
                    {t("scheduleDelete")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function ScheduleConversationAvatar({
  label,
  session,
  avatarRef,
  tone = "member",
}: {
  label: string;
  session?: LocalSession | null;
  avatarRef?: string | null;
  tone?: "keeper" | "member" | "mine";
}) {
  const toneClass =
    tone === "keeper"
      ? "bg-brand-100 text-brand-700 ring-brand-50"
      : tone === "mine"
        ? "bg-brand-600 text-white ring-white/30"
        : "bg-white/90 text-slate-700 ring-white/80";

  return (
    <MemberAvatarCircle
      session={session ?? null}
      avatarRef={avatarRef ?? null}
      name={label}
      ariaHidden
      className={`h-9 w-9 rounded-full text-sm font-bold shadow-sm ring-1 ${toneClass}`}
    />
  );
}

function ScheduleContextAudioBubble({
  session,
  event,
  isMine,
}: {
  session: LocalSession;
  event: ScheduleContextEvent;
  isMine: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const audioMedia = useResolvedMedia(session, event.audio_url, {
    contextEventId: event.id,
    refreshKey: attempt,
    forceRefresh: attempt > 0,
  });

  return (
    <AudioBubble
      messageId={event.id}
      url={audioMedia.url}
      durationMs={event.audio_duration_ms}
      isMine={isMine}
      loadFailed={audioMedia.status === "error"}
      onPlaybackError={() => setAttempt((value) => value + 1)}
    />
  );
}

function ScheduleLocationBubble({
  event,
  isMine,
  t,
}: {
  event: ScheduleContextEvent;
  isMine: boolean;
  t: ReturnType<typeof useLanguage>["t"];
}) {
  const mapUrl =
    event.latitude != null && event.longitude != null
      ? createGoogleMapUrl(event.latitude, event.longitude)
      : null;
  const detail = event.location_label || t("messageLocationShared");

  return (
    <a
      href={mapUrl ?? undefined}
      aria-disabled={!mapUrl}
      target={mapUrl ? "_blank" : undefined}
      rel={mapUrl ? "noreferrer" : undefined}
      onClick={(event) => {
        if (!mapUrl) event.preventDefault();
      }}
      className="flex min-w-40 max-w-full flex-col gap-1 no-underline sm:max-w-56"
    >
      <span className="flex items-center gap-1.5 text-sm font-semibold">
        <MapPinIcon className="h-5 w-5" aria-hidden="true" />
        <span>{t("messageLocationTitle")}</span>
      </span>
      <span
        className={`text-xs leading-5 ${
          isMine ? "text-brand-50" : "text-slate-700"
        }`}
      >
        {detail}
      </span>
      <span
        className={`text-xs font-medium leading-5 ${
          isMine ? "text-brand-100" : "text-brand-700"
        }`}
      >
        {mapUrl ? t("messageOpenMap") : t("chatMediaUnavailable")}
      </span>
    </a>
  );
}

function ScopeSelect({
  label,
  value,
  t,
  description,
  onChange,
}: {
  label: string;
  value: ScheduleRecurrenceScope;
  t: ReturnType<typeof useLanguage>["t"];
  description?: string;
  onChange: (scope: ScheduleRecurrenceScope) => void;
}) {
  return (
    <label>
      <span className="label">{label}</span>
      <select
        className="field"
        value={value}
        onChange={(event) =>
          onChange(event.target.value as ScheduleRecurrenceScope)
        }
      >
        <option value="single">{t("scheduleScopeSingle")}</option>
        <option value="future">{t("scheduleScopeFuture")}</option>
        <option value="all">{t("scheduleScopeAll")}</option>
      </select>
      {description ? (
        <span className="mt-1 block text-xs leading-5 text-slate-500">
          {description}
        </span>
      ) : null}
    </label>
  );
}

function DetailFact({ label, value, privateItem }: {
  label: string;
  value: string;
  privateItem?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className={`flex min-w-0 items-center gap-1 text-sm font-semibold [overflow-wrap:anywhere] ${
        privateItem ? "text-violet-800" : "text-ink"
      }`}>
        {privateItem && <LockBadge />}
        {value}
      </dd>
    </div>
  );
}

function ReminderDeliveryCard({
  delivery,
  t,
  language,
  compact = false,
  canSnooze = false,
  busy,
  onSnooze,
}: {
  delivery: ScheduleReminderStatus["current_member_delivery"];
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  compact?: boolean;
  canSnooze?: boolean;
  busy?: string | null;
  onSnooze?: (deliveryId: string, minutes: 5 | 10 | 30) => void;
}) {
  if (!delivery) {
    return (
      <div className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-500">
        {t("scheduleReminderStatusPending")}
      </div>
    );
  }

  return (
    <div className={`rounded-2xl bg-slate-50 text-sm text-slate-700 ${compact ? "px-2.5 py-2" : "p-3"}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className={`${compact ? "text-xs" : ""} truncate font-medium text-slate-900`}>
            {compact ? delivery.nickname : t("commonMe")}
          </div>
          <div className="mt-0.5 truncate text-xs text-slate-400">
            {reminderKindLabel(delivery.reminder_kind, t)} ·{" "}
            {formatDate(delivery.scheduled_for, language)}{" "}
            {formatTime(delivery.scheduled_for, language)}
          </div>
        </div>
        <span className={reminderDeliveryBadgeClass(delivery.status)}>
          {reminderDeliveryLabel(delivery.status, t)}
        </span>
      </div>
      {delivery.delivered_at ? (
        <div className="mt-2 text-xs text-slate-500">
          {t("scheduleReminderSentAt")}:{" "}
          {formatDate(delivery.delivered_at, language)}{" "}
          {formatTime(delivery.delivered_at, language)}
        </div>
      ) : null}
      {delivery.status === "failed" ? (
        <div className="mt-2 text-xs text-rose-600">
          {t("scheduleReminderRetrying")}
        </div>
      ) : null}
      {!compact &&
      canSnooze &&
      (delivery.status === "pending" || delivery.status === "failed") &&
      onSnooze ? (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[5, 10, 30].map((minutes) => (
            <button
              key={minutes}
              type="button"
              className="rounded-xl bg-white px-2 py-2 text-xs font-semibold text-brand-600 ring-1 ring-brand-100"
              disabled={busy?.startsWith(`snooze:${delivery.id}:`)}
              onClick={() => onSnooze(delivery.id, minutes as 5 | 10 | 30)}
            >
              {minutes === 5
                ? t("scheduleReminderSnooze5")
                : minutes === 10
                  ? t("scheduleReminderSnooze10")
                  : t("scheduleReminderSnooze30")}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "textarea:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (element) =>
      !element.hasAttribute("hidden") &&
      element.getAttribute("aria-hidden") !== "true" &&
      (element.offsetWidth > 0 ||
        element.offsetHeight > 0 ||
        element === document.activeElement),
  );
}

function isScheduleTimelineSystemEvent(event: ScheduleContextEvent): boolean {
  return !["text", "audio", "location"].includes(event.event_type);
}

function scheduleTimelineFallback(
  event: ScheduleContextEvent,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  switch (event.event_type) {
    case "audio":
      return t("chatAudioMessage");
    case "location":
      return t("messageLocationShared");
    case "created":
      return t("scheduleTimelineCreated");
    case "assigned":
      return t("scheduleTimelineAssigned");
    case "accepted":
      return t("scheduleTimelineAccepted");
    case "declined":
      return t("scheduleTimelineDeclined");
    case "completed":
      return t("scheduleTimelineCompleted");
    case "restored":
      return t("scheduleTimelineRestored");
    case "deleted":
      return t("scheduleTimelineDeleted");
    case "reminder_updated":
      return t("scheduleTimelineReminderUpdated");
    case "updated":
      return t("scheduleTimelineUpdated");
    default:
      return t("scheduleTimelineSystem");
  }
}

function reminderDeliveryLabel(
  value: string,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "processing") return t("scheduleReminderStatusProcessing");
  if (value === "sent") return t("scheduleReminderStatusSent");
  if (value === "skipped") return t("scheduleReminderStatusSkipped");
  if (value === "failed") return t("scheduleReminderStatusFailed");
  if (value === "gone") return t("scheduleReminderStatusGone");
  return t("scheduleReminderStatusPending");
}

function reminderKindLabel(
  value: string,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "snooze") return t("scheduleReminderKindSnooze");
  if (value === "overdue") return t("scheduleReminderKindOverdue");
  return t("scheduleReminderKindBeforeStart");
}

function reminderDeliveryBadgeClass(value: string): string {
  if (value === "processing") {
    return "rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 ring-1 ring-blue-100";
  }
  if (value === "sent") {
    return "rounded-full bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-100";
  }
  if (value === "failed" || value === "gone") {
    return "rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-100";
  }
  if (value === "skipped") {
    return "rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-200";
  }
  return "rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-100";
}
