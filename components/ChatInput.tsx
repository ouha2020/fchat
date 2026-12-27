"use client";


import { MicrophoneIcon, PlusIcon } from "@heroicons/react/24/outline";
import { PhotoIcon, MapPinIcon, LockClosedIcon } from "@/components/ui/FamilyIcons";
import Xiaoya from "@/components/ui/Xiaoya";

import { useComposerFit } from "@/components/ui/useComposerFit";
import { navigateMenu } from "@/components/ui/menuNavigation";
import dynamic from "next/dynamic";
import { matchesMember } from "@/lib/memberSearch";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";

import { noteLabel } from "@/lib/notes/labels";
import { noteExamples } from "@/lib/notes/intent";
import { useLanguage } from "@/components/LanguageProvider";
import { useDialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import {
  resolveChatDraft,
  shouldClearTextAfterSend,
  type ChatTextDraft,
  type SendTextResult,
} from "@/lib/chatInputDraft";
import { humanizeError } from "@/lib/errors";
import { formatDuration } from "@/lib/formatDuration";
import type { RecordingHandle, RecordingResult } from "@/lib/recordingService";
import type { FamilyMember } from "@/types/member";

const MemberSearch = dynamic(() => import("@/components/ui/MemberSearch"), { ssr: false });

export type ChatComposerHandle = {
  addressAssistant: () => void;
  replyPrivately: (memberId: string) => void;
  hasUnsent: () => boolean;
  isInteracting: () => boolean;
};

interface Props {
  replyRef?: Ref<ChatComposerHandle>;
  disabled?: boolean;
  sending?: boolean;
  onSendText: (draft: ChatTextDraft, draftUnchanged: () => boolean) => Promise<SendTextResult> | SendTextResult;
  onPickImage: (file: File) => Promise<void> | void;
  onSendLocation: () => Promise<void> | void;
  onSendAudio: (result: RecordingResult) => Promise<void> | void;
  members?: FamilyMember[];
  currentMemberId?: string | null;
  whisperTargetId?: string | null;
  onExitWhisper?: () => void;
  onSelectWhisper?: (memberId: string) => void;
  keeperMode?: boolean;
  onOpenKeeper?: () => void;
  onExitKeeper?: () => void;
}

type RecordingState =
  | { status: "idle" }
  | {
      status: "recording";
      handle: RecordingHandle;
      elapsedMs: number;
      stopping: boolean;
      manual: boolean;
    }
  | {
      status: "uploading";
      result: RecordingResult;
      objectUrl: string;
    }
  | {
      status: "failed";
      result: RecordingResult;
      objectUrl: string;
      error: string;
    };

const MAX_RECORD_MS = 60_000;
const MIN_RECORD_MS = 600;
const CONSENT_KEY = "family-chat:voice-recording-consent:v1";
const POPOVER_VIEWPORT_MARGIN = 8;
const POPOVER_MAX_HEIGHT = 320;
const POPOVER_MIN_HEIGHT = 72;
const iconButtonClass = "chat-compose-tool native-press";
const inputShellClass =
  "native-input-bar relative z-50 mx-auto w-full max-w-3xl shrink-0 overflow-visible";

export default function ChatInput({
  replyRef,
  disabled,
  sending,
  onSendText,
  onPickImage,
  onSendLocation,
  onSendAudio,
  members = [],
  currentMemberId = null,
  whisperTargetId = null,
  onSelectWhisper,
  onExitWhisper,
  keeperMode: keeperSelected = false,
  onOpenKeeper,
  onExitKeeper,
}: Props) {
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  // Keep the assistant's text out of both family and whisper submissions, even
  // when the user continues typing while a confirmation card is being created.
  const [chatText, setChatText] = useState("");
  // An untouched example can be shown again without protecting it as user input.
  const [keeperDraft, setKeeperDraft] = useState<{ text: string; preview?: boolean }>({ text: "" });
  const [noteHints, setNoteHints] = useState(false);
  const hasKeeperDraft = !!keeperDraft.text && !keeperDraft.preview;
  // Keep a typed address in place for IME and caret stability. After submit,
  // edits and retries still belong to the assistant even without the prefix.
  const [addressLocked, setAddressLocked] = useState(false);
  const text = keeperSelected ? keeperDraft.text : chatText;
  function setText(value: string, source: "input" | "example" = "input") {
    if (keeperSelected) setKeeperDraft({ text: value, preview: source === "example" });
    else setChatText(value);
  }
  const draft = resolveChatDraft(text, whisperTargetId, keeperSelected || addressLocked);
  const keeperMode = draft.to === "assistant";
  const typedAddress = keeperMode && !keeperSelected;
  const composing = useRef(false);
  const draftVersion = useRef(0);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const submittingText = useRef(false);
  const [recipientQuery, setRecipientQuery] = useState("");
  const recipientsRef = useRef(members);
  useLayoutEffect(() => { recipientsRef.current = members; }, [members]);
  const imageAudience = useRef<string | null>(null);
  const reselectRef = useRef<HTMLButtonElement>(null);
  const [recordingState, setRecordingState] = useState<RecordingState>({
    status: "idle",
  });
  const [actionsOpen, setActionsOpen] = useState(false);
  const [whisperPickerOpen, setWhisperPickerOpen] = useState(false);
  const [popoverMaxHeight, setPopoverMaxHeight] = useState(POPOVER_MAX_HEIGHT);
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);
  const inputShellRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const whisperPickerRef = useRef<HTMLDivElement>(null);
  const whisperOriginRef = useRef<HTMLButtonElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recordingStateRef = useRef<RecordingState>(recordingState);
  const voiceButtonRef = useRef<HTMLButtonElement>(null);
  const recordingAudience = useRef<string | null>(null);
  const keyboardRecording = useRef(false);
  const recordingBarRef = useRef<HTMLDivElement>(null);
  const safeRectRef = useRef<DOMRect | null>(null);
  const [slideOffActive, setSlideOffActive] = useState(false);
  const isHoldingRef = useRef(false);
  const recordingRequestRef = useRef<AbortController | null>(null);
  const docPointerCleanupRef = useRef<(() => void) | null>(null);
  const whisperCandidates = useMemo(() => members.filter(
    (member) => member.status === "active" && member.id !== currentMemberId,
  ), [members, currentMemberId]);
  const recipient = whisperCandidates.find((member) => member.id === whisperTargetId);
  const blocked = whisperTargetId !== null && !recipient;
  const canPickWhisper = Boolean(onSelectWhisper) && whisperCandidates.length > 0;

  const visibleRecipients = useMemo(() => recipientQuery
    ? whisperCandidates.filter((m) => matchesMember(m.nickname, recipientQuery)) : whisperCandidates,
    [recipientQuery, whisperCandidates]);
  // An unanswered microphone permission request has no draft; unmount aborts it.
  const unsent = !!chatText || hasKeeperDraft || recordingState.status !== "idle";
  useImperativeHandle(replyRef, () => ({
    hasUnsent: () => unsent,
    isInteracting: () => composing.current || !!recordingRequestRef.current ||
      recordingState.status === "recording" || actionsOpen || whisperPickerOpen,
    addressAssistant: requestKeeper,
    replyPrivately(memberId) {
      if (typedAddress) {
        toast.info(t("xiaoyaExitFirst"));
        return;
      }
      if (disabled || sending || composing.current || recordingRequestRef.current || recordingState.status !== "idle") {
        toast.info(t("chatBusy"));
        return;
      }
      void handleSelectWhisper(memberId, true);
    },
  }));

  useComposerFit(fieldRef, text, recordingState.status === "idle");
  useEffect(() => {
    if (!unsent) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  useLayoutEffect(() => {
    recordingStateRef.current = recordingState;
  }, [recordingState]);

  useLayoutEffect(() => {
    if (!blocked) return;
    // A pending microphone permission or pointer-up must not send after removal.
    const current = recordingStateRef.current;
    if (current.status === "uploading" || current.status === "failed") return;
    recordingRequestRef.current?.abort();
    recordingRequestRef.current = null;
    removeDocPointerListeners();
    if (current.status === "recording") {
      current.handle.cancel();
      setRecordingState({ status: "idle" });
    }
    setActionsOpen(false);
  }, [blocked]);

  useEffect(() => {
    return () => {
      recordingRequestRef.current?.abort();
      recordingRequestRef.current = null;
      removeDocPointerListeners();
      cleanupRecordingState(recordingStateRef.current);
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (recordingState.status === "recording" && recordingBarRef.current) {
      safeRectRef.current = recordingBarRef.current.getBoundingClientRect();
      if (keyboardRecording.current) {
        recordingBarRef.current.querySelector("button")?.focus({ preventScroll: true });
      }
    } else if (recordingState.status === "idle" && keyboardRecording.current) {
      keyboardRecording.current = false;
      voiceButtonRef.current?.focus({ preventScroll: true });
    }
  }, [recordingState.status]);

  useEffect(() => {
    if (recordingState.status !== "recording") return;
    const id = window.setInterval(() => {
      setRecordingState((current) => {
        if (current.status !== "recording") return current;
        return {
          ...current,
          elapsedMs: Date.now() - current.handle.startedAt,
        };
      });
    }, 200);
    return () => window.clearInterval(id);
  }, [recordingState.status]);

  useEffect(() => {
    if (recordingState.status !== "recording") return;
    if (recordingState.stopping) return;
    if (recordingState.elapsedMs < MAX_RECORD_MS) return;
    if (recordingState.manual || slideOffActive) {
      handleCancelRecording();
      setPrivacyNotice(t("inputVoiceCancelled"));
      return;
    }
    void stopRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingState, slideOffActive]);

  useEffect(() => {
    const visualViewport = window.visualViewport;
    let viewportFrame = 0;

    function discardForPrivacy() {
      audioRef.current?.pause();
      const current = recordingStateRef.current;
      if (current.status !== "recording" && !recordingRequestRef.current) return;
      if (current.status === "uploading" || current.status === "failed") return;
      recordingRequestRef.current?.abort();
      recordingRequestRef.current = null;
      removeDocPointerListeners();
      if (current.status === "recording") current.handle.cancel();
      setRecordingState({ status: "idle" });
      setPrivacyNotice(t("inputRecordingBackgroundStopped"));
    }

    function handleVisibilityChange() {
      if (document.visibilityState !== "visible") discardForPrivacy();
    }

    function queueViewportDiscard() {
      if (viewportFrame) return;
      viewportFrame = window.requestAnimationFrame(() => {
        viewportFrame = 0;
        discardForPrivacy();
      });
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", discardForPrivacy);
    window.addEventListener("pagehide", discardForPrivacy);
    window.addEventListener("beforeunload", discardForPrivacy);
    visualViewport?.addEventListener("resize", queueViewportDiscard);
    visualViewport?.addEventListener("scroll", queueViewportDiscard);
    window.addEventListener("resize", queueViewportDiscard);
    window.addEventListener("orientationchange", queueViewportDiscard);
    return () => {
      if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", discardForPrivacy);
      window.removeEventListener("pagehide", discardForPrivacy);
      window.removeEventListener("beforeunload", discardForPrivacy);
      visualViewport?.removeEventListener("resize", queueViewportDiscard);
      visualViewport?.removeEventListener("scroll", queueViewportDiscard);
      window.removeEventListener("resize", queueViewportDiscard);
      window.removeEventListener("orientationchange", queueViewportDiscard);
    };
  }, [t]);

  useEffect(() => {
    if (!actionsOpen && !whisperPickerOpen) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (moreMenuRef.current?.contains(target)) return;
      if (moreButtonRef.current?.contains(target)) return;
      if (whisperPickerRef.current?.contains(target) || reselectRef.current?.contains(target)) return;
      if (whisperPickerOpen && whisperOriginRef.current?.contains(target)) return;
      setActionsOpen(false);
      setWhisperPickerOpen(false);
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        setActionsOpen(false);
        setWhisperPickerOpen(false);
        restoreToolFocus(whisperPickerOpen);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [actionsOpen, whisperPickerOpen]);

  useLayoutEffect(() => {
    if (!actionsOpen && !whisperPickerOpen) return;
    const visualViewport = window.visualViewport;
    let frame = 0;

    const updateMaxHeight = () => {
      frame = 0;
      const viewportTop = visualViewport?.offsetTop ?? 0;
      const viewportHeight = visualViewport?.height ?? window.innerHeight;
      if (document.hidden || !Number.isFinite(viewportHeight) || viewportHeight <= 0) return;
      const shellRect = inputShellRef.current?.getBoundingClientRect();
      const fallbackTop = viewportTop + viewportHeight;
      const shellTop = shellRect?.top ?? fallbackTop;
      const availableHeight =
        shellTop - viewportTop - POPOVER_VIEWPORT_MARGIN * 2;
      const nextHeight = Math.floor(
        Math.min(
          POPOVER_MAX_HEIGHT,
          Math.max(POPOVER_MIN_HEIGHT, availableHeight),
        ),
      );
      setPopoverMaxHeight((current) =>
        current === nextHeight ? current : nextHeight,
      );
    };

    const queueUpdate = () => {
      if (frame || document.hidden) return;
      frame = window.requestAnimationFrame(updateMaxHeight);
    };

    queueUpdate();
    visualViewport?.addEventListener("resize", queueUpdate);
    visualViewport?.addEventListener("scroll", queueUpdate);
    window.addEventListener("resize", queueUpdate);
    window.addEventListener("orientationchange", queueUpdate);
    window.addEventListener("pageshow", queueUpdate);
    document.addEventListener("visibilitychange", queueUpdate);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      visualViewport?.removeEventListener("resize", queueUpdate);
      visualViewport?.removeEventListener("scroll", queueUpdate);
      window.removeEventListener("resize", queueUpdate);
      window.removeEventListener("orientationchange", queueUpdate);
      window.removeEventListener("pageshow", queueUpdate);
      document.removeEventListener("visibilitychange", queueUpdate);
    };
  }, [actionsOpen, whisperPickerOpen]);

  useEffect(() => {
    if (!actionsOpen && !whisperPickerOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const target = whisperPickerOpen
        ? whisperPickerRef.current
        : moreMenuRef.current;
      const first = !whisperPickerOpen && target?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)');
      (first || target)?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [actionsOpen, whisperPickerOpen]);

  useEffect(() => {
    if (whisperPickerOpen && !canPickWhisper) {
      setWhisperPickerOpen(false);
    }
  }, [canPickWhisper, whisperPickerOpen]);

  function expandRect(rect: DOMRect, margin: number): DOMRect {
    return new DOMRect(
      rect.left - margin,
      rect.top - margin,
      rect.width + margin * 2,
      rect.height + margin * 2,
    );
  }

  function removeDocPointerListeners() {
    docPointerCleanupRef.current?.();
    docPointerCleanupRef.current = null;
    setSlideOffActive(false);
    isHoldingRef.current = false;
  }

  function addDocPointerListeners(pointerId: number) {
    function isInZone(clientX: number, clientY: number): boolean {
      const rect = safeRectRef.current;
      if (!rect) return true;
      return (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      );
    }

    function handlePointerMove(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      setSlideOffActive(!isInZone(e.clientX, e.clientY));
    }

    function handlePointerUp(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      removeDocPointerListeners();
      const current = recordingStateRef.current;
      if (current.status === "idle") {
        recordingRequestRef.current?.abort();
        recordingRequestRef.current = null;
        return;
      }
      if (current.status !== "recording" || current.stopping) return;
      if (isInZone(e.clientX, e.clientY)) {
        void stopRecording();
      } else {
        handleCancelRecording();
      }
    }

    function handlePointerCancel(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      removeDocPointerListeners();
      const current = recordingStateRef.current;
      if (current.status === "idle") {
        recordingRequestRef.current?.abort();
        recordingRequestRef.current = null;
        return;
      }
      if (current.status !== "recording" || current.stopping) return;
      handleCancelRecording();
    }

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerCancel);

    docPointerCleanupRef.current = () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerCancel);
    };
  }

  function rememberAddress(value: string) {
    if (keeperSelected || whisperTargetId !== null || composing.current) return;
    if (!value && !submittingText.current) {
      setAddressLocked(false);
    } else if (!addressLocked) {
      // Replacing a command with just its body must not silently change its audience.
      const next = resolveChatDraft(value, null, false);
      if (next.to === "assistant" && next.text) setAddressLocked(true);
    }
  }

  async function submit() {
    const trimmed = text.trim();
    if (!trimmed || blocked || disabled || sending || composing.current || submittingText.current ||
        recordingRequestRef.current || recordingState.status !== "idle") return;
    submittingText.current = true;
    // Protect an explicit send while it is pending and if it needs a retry.
    if (keeperSelected && keeperDraft.preview) setKeeperDraft({ text });
    if (typedAddress) setAddressLocked(true);
    setActionsOpen(false);
    setWhisperPickerOpen(false);
    const submittedVersion = draftVersion.current;
    const draftUnchanged = () =>
      !!fieldRef.current && !composing.current && draftVersion.current === submittedVersion;
    try {
      const shouldClear = await onSendText(draft, draftUnchanged);
      if (draftUnchanged() && shouldClearTextAfterSend(shouldClear)) {
        draftVersion.current++;
        setText("");
        setAddressLocked(false);
      }
    } finally {
      submittingText.current = false;
    }
  }

  async function beginRecording(e?: React.PointerEvent<HTMLButtonElement>) {
    if (keeperMode || blocked || disabled || sending || recordingState.status !== "idle" ||
        submittingText.current || recordingRequestRef.current) return;
    if (e && (e.button !== 0 || e.isPrimary === false)) return;
    e?.preventDefault();
    const controller = new AbortController();
    recordingRequestRef.current = controller;
    recordingAudience.current = whisperTargetId;
    if (e) {
      safeRectRef.current = expandRect(e.currentTarget.getBoundingClientRect(), 40);
      addDocPointerListeners(e.pointerId);
    }
    isHoldingRef.current = true;

    setActionsOpen(false);
    setWhisperPickerOpen(false);
    setPrivacyNotice(null);

    let recordingStarted = false;
    try {
      if (!hasRecordingConsent()) {
        const ok = await dialog.confirm({
          title: t("inputRecordVoice"),
          message: t("inputRecordingConsent"),
        });
        if (!ok) return;
        saveRecordingConsent();
        if (controller.signal.aborted && fieldRef.current) setPrivacyNotice(t("voiceHoldAgain"));
      }
      if (controller.signal.aborted) return;
      const { startRecording } = await import("@/lib/recordingService");
      if (controller.signal.aborted || recordingRequestRef.current !== controller || !isHoldingRef.current) return;
      const handle = await startRecording(controller.signal);
      if (controller.signal.aborted || recordingRequestRef.current !== controller || !isHoldingRef.current) {
        handle.cancel();
        return;
      }
      recordingStarted = true;
      keyboardRecording.current = !e;
      setRecordingState({
        manual: !e,
        status: "recording",
        handle,
        elapsedMs: 0,
        stopping: false,
      });
    } catch (err) {
      if (!controller.signal.aborted && recordingRequestRef.current === controller) {
        toast.error(recordingStartErrorMessage(err));
      }
    } finally {
      if (!recordingStarted && recordingRequestRef.current === controller) {
        recordingRequestRef.current = null;
        removeDocPointerListeners();
      }
    }
  }

  async function stopRecording() {
    const current = recordingStateRef.current;
    if (current.status !== "recording" || current.stopping) return;
    const controller = recordingRequestRef.current;

    removeDocPointerListeners();
    if (blocked || recordingAudience.current !== whisperTargetId) {
      handleCancelRecording();
      return;
    }
    recordingStateRef.current = { ...current, stopping: true };
    setRecordingState(recordingStateRef.current);
    try {
      const result = await current.handle.stop();
      if (controller?.signal.aborted || recordingRequestRef.current !== controller) return;
      if (result.durationMs < MIN_RECORD_MS) {
        toast.info(t("inputRecordingTooShort"));
        setRecordingState({ status: "idle" });
        return;
      }

      const objectUrl = URL.createObjectURL(result.blob);
      setRecordingState({ status: "uploading", result, objectUrl });

      try {
        await onSendAudio(result);
        revokeObjectUrl(objectUrl);
        if (controller?.signal.aborted || recordingRequestRef.current !== controller) return;
        audioRef.current?.pause();
        audioRef.current = null;
        setRecordingState({ status: "idle" });
      } catch {
        if (controller?.signal.aborted || recordingRequestRef.current !== controller) return;
        setRecordingState({
          status: "failed",
          result,
          objectUrl,
          error: t("inputAudioSendFailed"),
        });
      }
    } catch (err) {
      if (controller?.signal.aborted || recordingRequestRef.current !== controller) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("recording_cancelled")) {
        toast.error(t("inputRecordStartError", { message: humanizeError(err, language) }));
      }
      setRecordingState({ status: "idle" });
    } finally {
      if (recordingRequestRef.current === controller) recordingRequestRef.current = null;
    }
  }

  function handleCancelRecording() {
    const current = recordingStateRef.current;
    if (current.status !== "recording" || current.stopping) return;
    recordingRequestRef.current?.abort();
    recordingRequestRef.current = null;
    removeDocPointerListeners();
    current.handle.cancel();
    setRecordingState({ status: "idle" });
  }

  function dismissFailed() {
    const current = recordingStateRef.current;
    audioRef.current?.pause();
    cleanupRecordingState(current);
    setRecordingState({ status: "idle" });
  }

  async function retrySend() {
    const current = recordingStateRef.current;
    if (blocked || sending || disabled || current.status !== "failed" ||
        recordingRequestRef.current || recordingAudience.current !== whisperTargetId) return;
    const controller = new AbortController();
    recordingRequestRef.current = controller;
    audioRef.current?.pause();
    setRecordingState({
      status: "uploading",
      result: current.result,
      objectUrl: current.objectUrl,
    });

    try {
      await onSendAudio(current.result);
      if (controller.signal.aborted) return;
      revokeObjectUrl(current.objectUrl);
      audioRef.current?.pause();
      audioRef.current = null;
      setRecordingState({ status: "idle" });
    } catch {
      if (controller.signal.aborted) return;
      setRecordingState({
        status: "failed",
        result: current.result,
        objectUrl: current.objectUrl,
        error: t("inputAudioSendFailed"),
      });
    } finally {
      if (recordingRequestRef.current === controller) recordingRequestRef.current = null;
    }
  }

  function handlePickImage() {
    if (keeperMode || blocked || disabled || sending || recordingRequestRef.current || recordingState.status !== "idle") return;
    setActionsOpen(false);
    setWhisperPickerOpen(false);
    imageAudience.current = whisperTargetId;
    fileRef.current?.click();
  }

  function handleSendLocation() {
    if (keeperMode || blocked || recordingRequestRef.current || disabled || sending || recordingState.status !== "idle") return;
    setActionsOpen(false);
    setWhisperPickerOpen(false);
    void onSendLocation();
  }

  function restoreToolFocus(fromPicker: boolean) {
    const trigger = fromPicker ? whisperOriginRef.current : null;
    (trigger?.isConnected ? trigger : reselectRef.current ?? moreButtonRef.current)?.focus({ preventScroll: true });
  }

  function handleOpenWhisperPicker(trigger: HTMLButtonElement) {
    if (keeperMode) {
      toast.info(t("xiaoyaExitFirst"));
      return;
    }
    if (whisperPickerOpen && whisperOriginRef.current === trigger) {
      setWhisperPickerOpen(false);
      trigger.focus({ preventScroll: true });
      return;
    }
    if (disabled || sending || composing.current || submittingText.current ||
        recordingRequestRef.current || recordingState.status !== "idle") {
      toast.info(t("chatBusy"));
      return;
    }
    if (!canPickWhisper) {
      toast.info(t("inputWhisperNoMembers"));
      return;
    }
    whisperOriginRef.current = trigger;
    setActionsOpen(false);
    setRecipientQuery("");
    setWhisperPickerOpen(true);
  }

  async function handleSelectWhisper(memberId: string, fromMessage = false) {
    const target = whisperCandidates.find((m) => m.id === memberId);
    if (!target || !onSelectWhisper || recordingRequestRef.current || submittingText.current || typedAddress) return;
    const switching = memberId !== whisperTargetId;
    // A re-selection after removal is explicit. A shortcut must never silently
    // move a draft to another audience, including from a paused conversation.
    const discard = switching && !!whisperTargetId && (!blocked || fromMessage);
    if (chatText && switching && (discard || fromMessage)) {
      const version = draftVersion.current;
      const confirmed = await dialog.confirm({
        title: t("chatChangeRecipient"),
        message: t(discard ? "chatSwitchDraft" : keeperMode ? "xiaoyaFamilyDraftToPrivate" : "chatDraftToPrivate",
          { name: target.nickname }),
        confirmLabel: t(discard ? "whisperDiscard" : "chatChangeRecipient"),
        cancelLabel: t("commonCancel"),
        danger: discard,
      });
      if (!confirmed || version !== draftVersion.current || !fieldRef.current) return;
    }
    if (!recipientsRef.current.some((m) => m.id === memberId && m.status === "active")) {
      toast.info(t("whisperTargetUnavailable"));
      return;
    }
    if (switching) {
      draftVersion.current++;
      if (discard) setChatText("");
      onSelectWhisper(memberId);
    }
    setActionsOpen(false);
    setWhisperPickerOpen(false);
    requestAnimationFrame(() => fieldRef.current?.focus({ preventScroll: true }));
  }

  async function leaveWhisper() {
    if (!onExitWhisper || composing.current || recordingRequestRef.current || submittingText.current) return;
    if (whisperTargetId && text) {
      const version = draftVersion.current;
      const confirmed = await dialog.confirm({
        title: t("whisperDiscard"),
        message: t("whisperDiscardConfirm"),
        confirmLabel: t("whisperDiscard"),
        cancelLabel: t("commonCancel"),
        danger: true,
      });
      if (!confirmed || draftVersion.current !== version) return;
      draftVersion.current++;
      setText("");
    }
    setWhisperPickerOpen(false);
    onExitWhisper();
  }

  function requestKeeper() {
    if (!onOpenKeeper || whisperTargetId !== null) return;
    if (disabled || sending || composing.current || submittingText.current ||
        recordingRequestRef.current || recordingState.status !== "idle") {
      toast.info(t("chatBusy"));
      return;
    }
    setActionsOpen(false);
    setWhisperPickerOpen(false);
    if (!fieldRef.current) return;
    if (!keeperMode) onOpenKeeper();
    fieldRef.current.focus({ preventScroll: true });
  }

  async function closeKeeper() {
    setNoteHints(false);
    if (!onExitKeeper || sending || submittingText.current || composing.current) return;
    if (typedAddress) {
      // Do not expose a manually addressed draft to chat or overwrite an
      // earlier draft parked by tapping the assistant's close button.
      if (hasKeeperDraft && text) {
        const version = draftVersion.current;
        const discard = await dialog.confirm({
          title: t("xiaoyaExit"),
          message: t("xiaoyaDraftConflict"),
          confirmLabel: t("whisperDiscard"),
          cancelLabel: t("commonCancel"),
          danger: true,
        });
        if (!discard || !fieldRef.current || version !== draftVersion.current) return;
      } else if (text) {
        setKeeperDraft({ text });
      }
      setChatText("");
      setAddressLocked(false);
    }
    draftVersion.current++;
    onExitKeeper();
    fieldRef.current?.focus({ preventScroll: true });
  }

  function recordingStartErrorMessage(err: unknown): string {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (
      rawMsg.includes("Permission") ||
      rawMsg.toLowerCase().includes("denied") ||
      rawMsg.includes("NotAllowedError")
    ) {
      return t("inputMicPermission");
    }
    if (
      rawMsg.includes("recording_unsupported") ||
      rawMsg.includes("media_recorder_unsupported")
    ) {
      return t("inputRecordingUnsupported");
    }
    return t("inputRecordStartError", {
      message: humanizeError(err, language),
    });
  }

  const whisperBar = whisperTargetId && onExitWhisper ? (
    <div className="flex flex-wrap items-center gap-x-2 border-b border-violet-100 bg-violet-50 px-3 text-sm text-violet-900">
      <div role="status" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 font-semibold">
        <LockClosedIcon className="h-6 w-6 shrink-0" aria-hidden="true" />
        {recipient ? (
          <span className="line-clamp-2 break-words py-1 [overflow-wrap:anywhere]" title={recipient.nickname}>
            {t("whisperModeLabel", { nickname: recipient.nickname })}
          </span>
        ) : (
          <span className="py-2">{t("whisperTargetUnavailable")}</span>
        )}
      </div>
      {recordingState.status === "idle" ? (
        <div className={blocked ? "flex w-full items-center justify-end gap-2 pb-1" : ""}>
          {canPickWhisper && (blocked || whisperCandidates.length > 1) ? (
            <button type="button" ref={reselectRef} disabled={sending} aria-haspopup="dialog"
              aria-expanded={whisperPickerOpen}
              aria-controls={whisperPickerOpen ? "chat-input-whisper-picker" : undefined}
              className="native-press min-h-11 min-w-11 rounded-xl px-2 text-sm font-semibold text-violet-800 hover:bg-violet-100"
              onClick={(event) => handleOpenWhisperPicker(event.currentTarget)}>
              {t(blocked ? "whisperReselect" : "chatChangeRecipient")}
            </button>
          ) : null}
          <button type="button" disabled={sending} onClick={() => void leaveWhisper()}
            className="native-press min-h-11 min-w-11 rounded-xl px-2 font-semibold text-violet-800 hover:bg-violet-100">
            {blocked && text ? t("whisperDiscard") : t("whisperExit")}
          </button>
        </div>
      ) : null}
    </div>
  ) : null;

  if (recordingState.status === "recording") {
    return (
      <div
        ref={recordingBarRef}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) handleCancelRecording();
        }}
        className={inputShellClass}
      >
        {whisperBar}
        <div className="px-3 py-2 sm:px-4">
          <div
            className={
              slideOffActive
                ? "flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-slate-100/90 px-4 text-sm text-slate-500 shadow-sm ring-1 ring-white/70 transition-colors"
                : "flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-rose-50/95 px-4 text-sm text-rose-700 shadow-sm ring-1 ring-rose-100/80 transition-colors"
            }
          >
            <span
              aria-hidden
              className={
                slideOffActive
                  ? "inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-slate-400"
                  : recordingState.stopping
                    ? "inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-rose-500"
                    : "inline-block h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500"
              }
            />
            <span role="status" className="min-w-0 font-semibold leading-tight">
              {recordingState.manual ? t("voiceManualHint") : slideOffActive
                ? t("inputRecordingReleaseCancel")
                : t("inputRecordingHoldHint")}
            </span>
            <span className="font-mono tabular-nums">
              {formatDuration(recordingState.elapsedMs)}
            </span>
          </div>
          {recordingState.manual && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" className="btn-secondary" disabled={recordingState.stopping}
                onClick={handleCancelRecording}>{t("commonCancel")}</button>
              <button type="button" className="btn-primary chat-compose-send" data-private={!!whisperTargetId}
                disabled={recordingState.stopping || blocked || recordingState.elapsedMs < MIN_RECORD_MS}
                onClick={() => void stopRecording()}>{t("commonSend")}</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (recordingState.status === "uploading") {
    return (
      <div
        className={inputShellClass}
      >
        {whisperBar}
        <div className="flex items-center gap-1.5 px-2.5 py-2 sm:gap-2 sm:px-4">
          <div className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-blue-50/95 px-3 text-sm text-blue-700 shadow-sm ring-1 ring-blue-100/80">
            <span
              aria-hidden
              className="inline-block h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-blue-500"
            />
            <span className="truncate font-semibold">{t("inputRecordingSending")}</span>
            <span className="font-mono tabular-nums">
              {formatDuration(recordingState.result.durationMs)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (recordingState.status === "failed") {
    return (
      <div
        className={inputShellClass}
      >
        {whisperBar}
        <div className="space-y-2 px-3 py-2 sm:px-4">
          <div role="alert" className="rounded-2xl bg-rose-50/95 px-3 py-2 text-xs text-rose-700 shadow-sm ring-1 ring-rose-100/80">
            {recordingState.error}
          </div>
          <audio ref={audioRef} controls preload="metadata" src={recordingState.objectUrl}
            aria-label={t("voicePreview")} className="h-11 w-full" controlsList="nodownload" />
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-40 flex-1 items-center justify-center gap-2 rounded-2xl bg-white/90 px-3 py-3 text-sm text-slate-700 shadow-sm ring-1 ring-white/80">
              <span className="truncate font-semibold">
                {t("inputRecordingDone")}
              </span>
              <span className="font-mono tabular-nums">
                {formatDuration(recordingState.result.durationMs)}
              </span>
            </div>
            <button
              type="button"
              className="btn-secondary h-10 px-3 text-sm"
              onClick={dismissFailed}
            >
              {t("inputDeleteRecording")}
            </button>
            <button
              type="button"
              className="btn-primary native-press h-10 px-4 text-sm shadow-none"
              disabled={blocked || sending || disabled}
              onClick={() => void retrySend()}
            >
              {t("inputRetryAudioSend")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={inputShellRef}
      className={inputShellClass}
    >
      {whisperBar}
      {actionsOpen && !blocked && !keeperMode ? (
        <div
          id="chat-input-actions-menu"
          ref={moreMenuRef}
          tabIndex={-1}
          className="chat-input-actions-popover chat-input-actions-labeled native-scroll"
          style={{ maxHeight: popoverMaxHeight }}
          role="menu"
          onKeyDown={navigateMenu}
          aria-label={t("inputMoreActions")}
        >
          <button
            type="button"
            className="chat-input-tool native-press"
            aria-label={t("inputSendImage")}
            title={t("inputSendImage")}
            role="menuitem"
            disabled={blocked || disabled || sending}
            onClick={handlePickImage}
          >
            <PhotoIcon className="h-9 w-9" aria-hidden="true" />
            {t("chatToolPhoto")}
          </button>
          <button
            type="button"
            className="chat-input-tool native-press"
            aria-label={t("inputSendLocation")}
            title={t("inputSendLocation")}
            role="menuitem"
            disabled={blocked || disabled || sending}
            onClick={handleSendLocation}
          >
            <MapPinIcon className="h-9 w-9" aria-hidden="true" />
            {t("chatToolLocation")}
          </button>
          <button
            type="button"
            className="chat-input-tool native-press"
            role="menuitem"
            aria-haspopup="dialog"
            title={canPickWhisper ? t("inputWhisper") : t("inputWhisperNoMembers")}
            disabled={disabled || sending || !canPickWhisper}
            onClick={(event) => handleOpenWhisperPicker(moreButtonRef.current ?? event.currentTarget)}
          >
            <LockClosedIcon className="h-9 w-9" aria-hidden="true" />
            {t("inputWhisper")}
          </button>
          <button
            type="button"
            className="chat-input-tool native-press"
            role="menuitem"
            aria-label={t("keeperTalk")}
            title={t(whisperTargetId !== null ? "keeperExitWhisperFirst" : "keeperTalk")}
            disabled={disabled || sending || !onOpenKeeper || whisperTargetId !== null}
            onClick={requestKeeper}
          >
            <Xiaoya className="h-9 w-9 bg-brand-50" pose="wave" />
            {t("chatToolKeeper")}
          </button>
        </div>
      ) : null}
      {whisperPickerOpen ? (
        <div
          id="chat-input-whisper-picker"
          ref={whisperPickerRef}
          tabIndex={-1}
          className="chat-input-whisper-popover"
          style={{ maxHeight: popoverMaxHeight }}
          role="dialog"
          aria-label={t("inputWhisperPick")}
        >
          <div className="flex items-center gap-2 border-b border-violet-50 px-3 py-2 text-sm font-semibold text-violet-800">
            <LockClosedIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t("inputWhisperPick")}</span>
          </div>
          <div className="native-scroll chat-input-whisper-list">
            {whisperCandidates.length > 5 || recipientQuery ? (
              <div className="px-2 py-1">
                <MemberSearch value={recipientQuery} onChange={setRecipientQuery} />
              </div>
            ) : null}
            {!visibleRecipients.length && <p role="status" className="px-4 py-2 text-sm text-slate-600">{t("chatNoPerson")}</p>}
            {visibleRecipients.map((member) => (
              <button
                key={member.id}
                type="button"
                className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-800 transition hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-200"
                aria-pressed={member.id === whisperTargetId}
                onClick={() => void handleSelectWhisper(member.id)}
              >
                <span
                  aria-hidden
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700"
                >
                  {Array.from(member.nickname.trim())[0] || "?"}
                </span>
                <span className="min-w-0 flex-1 break-words font-semibold [overflow-wrap:anywhere]">
                  {member.nickname}
                </span>
                {member.id === whisperTargetId ? (
                  <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">
                    {t("inputWhisperCurrent")}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="min-h-11 w-full border-t border-slate-100 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            onClick={() => {
              setWhisperPickerOpen(false);
              restoreToolFocus(true);
            }}
          >
            {t("commonCancel")}
          </button>
        </div>
      ) : null}
      {privacyNotice ? (
        <div role="status" className="border-b border-amber-100/70 bg-amber-50/90 px-4 py-2 text-xs text-amber-700">
          {privacyNotice}
        </div>
      ) : null}
      {keeperMode && noteHints && !text && (
        <div className="native-scroll mx-3 max-h-[30dvh] overflow-y-auto rounded-2xl bg-white px-3">
          {noteExamples[language].map(hint => <button type="button" key={hint} disabled={disabled || sending}
            className="native-press block min-h-11 w-full border-b border-stone-100 py-2 text-left text-sm font-medium"
            onClick={() => { setText(hint, "example"); setNoteHints(false); }}>{hint}</button>)}
        </div>
      )}
      {keeperMode ? (
        <div className="flex items-center gap-1 px-3 pt-1 text-sm sm:px-4">
          <button type="button" onClick={closeKeeper} disabled={disabled || sending}
            aria-label={t("xiaoyaExit")} title={t("xiaoyaExit")}
            className="native-press inline-flex min-h-11 shrink-0 items-center rounded-full focus-visible:ring-2 focus-visible:ring-brand-600">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-3 py-1 font-semibold text-brand-950">
              @{t("xiaoyaName")} <span aria-hidden="true" className="text-lg leading-5">×</span>
            </span>
          </button>
          <span role="status" id="xiaoya-mode-label" className="min-w-0 text-slate-600">
            <span className="sr-only">{t("keeperModeLabel")} </span>{t("xiaoyaTextOnly")}
          </span>
          <button type="button" className="native-press ml-auto min-h-11 min-w-11 shrink-0 rounded-xl px-2 font-semibold text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-50"
            aria-pressed={noteHints} disabled={disabled || sending || !!text}
            onClick={() => setNoteHints(!noteHints)}>{noteLabel[language].name}</button>
          <button type="button" className="native-press min-h-11 min-w-11 shrink-0 px-1 font-semibold text-brand-700 disabled:opacity-50"
            aria-label={t("xiaoyaFillExample")} title={t("xiaoyaFillExample")}
            disabled={disabled || sending || !!text} onClick={() => {
              if (text || composing.current || submittingText.current) return;
              draftVersion.current++;
              setText(t("xiaoyaExample"), "example");
              fieldRef.current?.focus({ preventScroll: true });
            }}>
            {t("xiaoyaExampleLabel")}
          </button>
        </div>
      ) : null}
      <div className="chat-compose-pill" data-private={whisperTargetId !== null}>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f && !keeperMode && !blocked && imageAudience.current === whisperTargetId) await onPickImage(f);
            if (fileRef.current) fileRef.current.value = "";
          }}
        />
        <button
          ref={moreButtonRef}
          type="button"
          className={iconButtonClass}
          aria-label={t("inputMoreActions")}
          title={t("inputMoreActions")}
          disabled={keeperMode || blocked || disabled || sending}
          aria-describedby={keeperMode ? "xiaoya-mode-label" : undefined}
          aria-haspopup="menu"
          aria-expanded={actionsOpen}
          aria-controls={actionsOpen ? "chat-input-actions-menu" : undefined}
          onClick={() => {
            setWhisperPickerOpen(false);
            setActionsOpen((open) => !open);
          }}
        ><PlusIcon className="h-7 w-7" aria-hidden /></button>
        <textarea
          ref={fieldRef}
          rows={1}
          className="field chat-compose-field flex-1 resize-none"
          data-private={whisperTargetId !== null}
          aria-label={recipient ? t("whisperModeLabel", { nickname: recipient.nickname })
            : keeperMode ? t("keeperInputPlaceholder") : t("inputPlaceholder")}
          aria-describedby={keeperMode ? "xiaoya-mode-label" : undefined}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => {
            composing.current = false;
            rememberAddress(e.currentTarget.value);
          }}
          autoComplete="off"
          spellCheck={whisperTargetId ? false : undefined}
          placeholder={keeperMode ? t("keeperInputPlaceholder") : t("inputPlaceholder")}
          value={text}
          disabled={disabled}
          style={{ fontSize: 16 }}
          readOnly={blocked}
          onChange={(e) => {
            draftVersion.current++;
            setText(e.target.value);
            rememberAddress(e.target.value);
            setActionsOpen(false);
            setWhisperPickerOpen(false);
          }}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (e.key === "Escape" && keeperMode) {
              e.preventDefault();
              void closeKeeper();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button
          ref={voiceButtonRef}
          type="button"
          className={iconButtonClass}
          style={{
            touchAction: "none",
          }}
          aria-label={t("inputRecordVoice")}
          title={t("inputRecordVoice")}
          disabled={keeperMode || blocked || disabled || sending}
          aria-describedby={keeperMode ? "xiaoya-mode-label" : undefined}
          onPointerDown={(e) => void beginRecording(e)}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => { if (e.detail === 0) void beginRecording(); }}
        ><MicrophoneIcon className="h-6 w-6" aria-hidden /></button>
        {(!!text || blocked || sending || keeperMode) && <button
          type="button"
          className="btn-primary native-press chat-compose-send"
          data-private={whisperTargetId !== null}
          aria-busy={sending}
          onMouseDown={(e) => e.preventDefault()}
          disabled={blocked || disabled || sending || !text.trim()}
          onClick={() => void submit()}
        >
          {t("commonSend")}
        </button>}
      </div>
    </div>
  );
}

function hasRecordingConsent(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(CONSENT_KEY) === "yes";
  } catch {
    return false;
  }
}

function saveRecordingConsent(): void {
  try {
    window.localStorage.setItem(CONSENT_KEY, "yes");
  } catch {
    // Best effort only. If localStorage is blocked, ask again next time.
  }
}

function cleanupRecordingState(state: RecordingState): void {
  if (state.status === "recording") {
    state.handle.cancel();
    return;
  }
  if (state.status === "uploading" || state.status === "failed") {
    revokeObjectUrl(state.objectUrl);
  }
}

function revokeObjectUrl(url: string): void {
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Best effort only.
  }
}
