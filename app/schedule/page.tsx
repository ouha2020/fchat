"use client";

import { calendarLabel } from "@/lib/format";
import { ArrowLeftIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { CalendarDaysIcon, MapPinIcon, LockClosedIcon, PlusIcon, MicrophoneIcon } from "@/components/ui/FamilyIcons";

import Link from "next/link";
import { pageOrigin } from "@/lib/pageOrigin";
import { useRouter } from "next/navigation";
import {
  useCallback,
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
import AppLoading from "@/components/AppLoading";
import AudioBubble from "@/components/AudioBubble";
import LinkifiedText from "@/components/LinkifiedText";
import MemberAvatarCircle from "@/components/MemberAvatarCircle";
import { useDialog } from "@/components/Dialog";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { humanizeError, isNetworkError } from "@/lib/errors";
import { validateMember } from "@/lib/familyService";
import { getJapanHoliday, type JapanHoliday } from "@/lib/japanHolidays";
import { createLatestRequestGate } from "@/lib/latestRequest";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { createGoogleMapUrl, getCurrentLocation } from "@/lib/locationService";
import { useResolvedMedia } from "@/lib/mediaClient";
import { listMembers } from "@/lib/memberService";
import { uploadChatAudio } from "@/lib/messageService";
import { startRecording, type RecordingHandle } from "@/lib/recordingService";
import { sendScheduleCollaborationNotification } from "@/lib/scheduleCollaborationClient";
import {
  resolveScheduleCreationNotification,
  type ScheduleCollaborationNotifyType,
} from "@/lib/scheduleCollaborationPolicy";
import {
  canManageScheduleItem,
  canRespondScheduleAssignment,
  canSetScheduleItemStatus,
  isConfirmedScheduleAssignee,
} from "@/lib/scheduleAssignmentPolicy";
import {
  createScheduleContextEvent,
  createScheduleItem,
  deleteScheduleContextEvent,
  deleteScheduleItem,
  getScheduleItem,
  getScheduleCollaboration,
  getScheduleReminderStatus,
  listScheduleContextEvents,
  listScheduleItems,
  respondScheduleAssignment,
  replaceScheduleItemRecurrence,
  searchScheduleItems,
  setScheduleItemStatus,
  snoozeScheduleReminder,
  updateScheduleItem,
} from "@/lib/scheduleService";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import type { FamilyMember } from "@/types/member";
import type {
  ScheduleItem,
  ScheduleCollaboration,
  ScheduleContextEvent,
  ScheduleContextVisibility,
  ScheduleRecurrenceScope,
  ScheduleRecurrenceRule,
  ScheduleReminderOffset,
  ScheduleReminderStatus,
  ScheduleItemType,
  ScheduleVisibility,
} from "@/types/schedule";

type ScheduleViewMode = "day" | "week" | "month";
type ScheduleAssigneeFilter = "all" | string;
type ScheduleTypeFilter = "all" | ScheduleItemType;
type ScheduleVisibilityFilter = "all" | ScheduleVisibility;
const REMINDER_OFFSETS: ScheduleReminderOffset[] = [0, 10, 30, 60, 1440];
const SCHEDULE_FALLBACK_POLL_MS = 30_000;

interface ScheduleReminderMessage {
  type: "family-chat:schedule-reminder";
  familyId?: string | null;
  scheduleItemId?: string | null;
}

interface ScheduleRealtimeEvent {
  id?: string | null;
  family_id?: string | null;
  schedule_item_id?: string | null;
  recipient_member_id?: string | null;
  event_type?: string | null;
}

interface ScheduleFormState {
  title: string;
  note: string;
  itemType: ScheduleItemType;
  visibility: ScheduleVisibility;
  date: string;
  time: string;
  endDate: string;
  endTime: string;
  assigneeMemberId: string;
  reminderOffsets: ScheduleReminderOffset[];
  recurrenceRule: ScheduleRecurrenceRule;
}

const VIEW_MODES: ScheduleViewMode[] = ["month", "week", "day"];
const TYPE_FILTERS: ScheduleTypeFilter[] = [
  "all",
  "schedule",
  "todo",
  "reminder",
];
const VISIBILITY_FILTERS: ScheduleVisibilityFilter[] = [
  "all",
  "family",
  "private",
];
const SCHEDULE_MAX_RECORD_MS = 60_000;
const SCHEDULE_MIN_RECORD_MS = 600;
const SCHEDULE_COMPOSER_ICON_BUTTON_CLASS = "tool-icon-button native-press";

export default function SchedulePage() {
  const router = useRouter();
  const dialog = useDialog();
  const toast = useToast();
  const { language, t } = useLanguage();

  const [session, setSession] = useState<LocalSession | null>(null);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [myTodayItems, setMyTodayItems] = useState<ScheduleItem[]>([]);
  const [viewMode, setViewMode] = useState<ScheduleViewMode>("month");
  const [queryItemId, setQueryItemId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date>(() =>
    startOfDay(new Date()),
  );
  const [searchText, setSearchText] = useState("");
  const [debouncedSearchText, setDebouncedSearchText] = useState("");
  const [assigneeFilter, setAssigneeFilter] =
    useState<ScheduleAssigneeFilter>("all");
  const [typeFilter, setTypeFilter] = useState<ScheduleTypeFilter>("all");
  const [visibilityFilter, setVisibilityFilter] =
    useState<ScheduleVisibilityFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [openOnly, setOpenOnly] = useState(false);
  const [rangeFailed, setRangeFailed] = useState(false);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const pendingWrites = useRef(new Set<string>());
  const [createOrigin, setCreateOrigin] = useState("");
  const [editOrigin, setEditOrigin] = useState("");
  const newButton = useRef<HTMLButtonElement>(null);
  const previousScroll = useRef(0);

  function beginWrite(key: string) {
    if (pendingWrites.current.has(key)) return false;
    pendingWrites.current.add(key);
    setBusy(key);
    return true;
  }

  function endWrite(key: string) {
    pendingWrites.current.delete(key);
    const pending = Array.from(pendingWrites.current).at(-1) ?? null;
    setBusy((current) => current === key ? pending : current);
  }
  const [form, setForm] = useState<ScheduleFormState>(() =>
    defaultFormState(null),
  );
  const [selectedItem, setSelectedItem] = useState<ScheduleItem | null>(null);
  const [collaboration, setCollaboration] =
    useState<ScheduleCollaboration | null>(null);
  const [collaborationLoading, setCollaborationLoading] = useState(false);
  const [contextEvents, setContextEvents] = useState<ScheduleContextEvent[]>([]);
  const [contextEventsLoading, setContextEventsLoading] = useState(false);
  const [reminderStatus, setReminderStatus] =
    useState<ScheduleReminderStatus | null>(null);
  const [reminderStatusLoading, setReminderStatusLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const commentRevision = useRef(0);
  const [contextVisibility, setContextVisibility] =
    useState<ScheduleContextVisibility>("family");
  const [contextRecipientId, setContextRecipientId] = useState("");
  const [declineNote, setDeclineNote] = useState("");
  const [showDeclineNote, setShowDeclineNote] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState<ScheduleFormState>(() =>
    defaultFormState(null),
  );
  const [editScope, setEditScope] =
    useState<ScheduleRecurrenceScope>("single");
  const [deleteScope, setDeleteScope] =
    useState<ScheduleRecurrenceScope>("single");
  const selectedItemIdRef = useRef<string | null>(null);
  const detailTargetIdRef = useRef<string | null>(null);
  const detailOpeningRef = useRef(false);
  const editModeRef = useRef(false);
  const detailVisitRef = useRef(0);
  const itemsRequestPendingRef = useRef(false);
  const readRequestsRef = useRef({
    items: createLatestRequestGate(),
    detail: createLatestRequestGate(),
    backgroundDetail: createLatestRequestGate(),
    collaboration: createLatestRequestGate(),
    context: createLatestRequestGate(),
    reminder: createLatestRequestGate(),
  });
  const pendingScheduleRefreshRef = useRef(false);
  const scheduleRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const seenScheduleEventIdsRef = useRef<Set<string>>(new Set());
  const syncWarningShownRef = useRef(false);
  const refreshRetryRef = useRef({
    failures: 0,
    retryAt: 0,
    noticeShown: false,
  });
  const [origin, setOrigin] = useState<ReturnType<typeof pageOrigin> | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const invalidateDetailReads = useCallback(() => {
    const gates = readRequestsRef.current;
    gates.detail.invalidate();
    gates.backgroundDetail.invalidate();
    gates.collaboration.invalidate();
    gates.context.invalidate();
    gates.reminder.invalidate();
    detailTargetIdRef.current = null;
    detailOpeningRef.current = false;
    detailVisitRef.current += 1;
  }, []);

  useEffect(() => () => {
    readRequestsRef.current.items.invalidate();
    invalidateDetailReads();
  }, [invalidateDetailReads, session]);

  const activeMembers = useMemo(
    () => members.filter((member) => member.status === "active"),
    [members],
  );
  const resolvingAssignee = assigneeFilter !== "all" && loading;
  const assigneeUnavailable = !resolvingAssignee && assigneeFilter !== "all" &&
    !activeMembers.some((member) => member.id === assigneeFilter);
  const range = useMemo(
    () => getRange(viewMode, selectedDate),
    [selectedDate, viewMode],
  );
  const visibleItems = useMemo(() => items
    .filter((item) => !openOnly || item.status === "active")
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)), [items, openOnly]);
  const groupedItems = useMemo(() => groupItemsByDay(visibleItems), [visibleItems]);
  const visibleDays = useMemo(
    () => daysForView(viewMode, selectedDate),
    [selectedDate, viewMode],
  );
  const monthCalendarDays = useMemo(
    () => calendarDaysForMonth(selectedDate),
    [selectedDate],
  );
  const hasActiveFilters =
    debouncedSearchText.trim().length > 0 ||
    assigneeFilter !== "all" ||
    typeFilter !== "all" ||
    visibilityFilter !== "all";
  const myOpenTodayItems = useMemo(
    () =>
      myTodayItems.filter(
        (item) =>
          isConfirmedScheduleAssignee(item, session?.member_id) &&
          item.status === "active",
      ),
    [myTodayItems, session?.member_id],
  );
  useEffect(() => {
    selectedItemIdRef.current = selectedItem?.id ?? null;
  }, [selectedItem?.id]);

  useEffect(() => {
    editModeRef.current = editMode;
  }, [editMode]);

  useEffect(() => {
    if (hasActiveFilters) setSearchOpen(true);
    if (assigneeFilter !== "all" || typeFilter !== "all" || visibilityFilter !== "all") {
      setFiltersOpen(true);
    }
  }, [hasActiveFilters, assigneeFilter, typeFilter, visibilityFilter]);

  useEffect(() => {
    const readUrlState = () => {
      const params = new URLSearchParams(window.location.search);
      const nextView = parseViewMode(params.get("view"));
      const nextDate = parseDateParam(params.get("date"));
      const nextQuery = (params.get("q") ?? "").trim().slice(0, 40);
      const nextType = parseTypeFilter(params.get("type"));
      const nextVisibility = parseVisibilityFilter(params.get("visibility"));
      const nextAssignee = parseAssigneeFilter(params.getAll("assignee"));

      setOpenOnly(params.get("open") === "1");
      setViewMode(nextView);
      setSelectedDate(nextDate);
      setSearchText(nextQuery);
      setDebouncedSearchText(nextQuery);
      setTypeFilter(nextType);
      setVisibilityFilter(nextVisibility);
      setAssigneeFilter(nextAssignee);
      setQueryItemId(params.get("item"));
      setOrigin(pageOrigin(params));
    };
    readUrlState();
    window.addEventListener("popstate", readUrlState);
    return () => window.removeEventListener("popstate", readUrlState);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchText(searchText.trim().slice(0, 40));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    if (!origin) return;
    const params = new URLSearchParams();
    params.set("view", viewMode);
    params.set("date", toDateInput(selectedDate));
    if (debouncedSearchText) params.set("q", debouncedSearchText);
    if (assigneeFilter !== "all") params.set("assignee", assigneeFilter);
    if (typeFilter !== "all") params.set("type", typeFilter);
    if (visibilityFilter !== "all") {
      params.set("visibility", visibilityFilter);
    }
    if (queryItemId) params.set("item", queryItemId);
    if (origin.source) params.set("from", origin.source);
    if (origin.source === "members" && origin.fromMe) params.set("membersFrom", "me");
    if (openOnly) params.set("open", "1");
    const nextUrl = `/schedule?${params.toString()}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== nextUrl) router.replace(nextUrl, { scroll: false });
  }, [
    assigneeFilter,
    debouncedSearchText,
    queryItemId,
    origin,
    openOnly,
    router,
    selectedDate,
    typeFilter,
    viewMode,
    visibilityFilter,
  ]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    if (!isSupabaseConfigured()) {
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    const local = loadSession();
    if (!local) {
      router.replace("/");
      return () => {
        cancelled = true;
      };
    }
    const localSession = local;
    const context = captureMessageCacheContext(local);
    const isCurrent = () => !cancelled && isMessageContextCurrent(context);

    async function run() {
      try {
        const fresh = await validateMember(
          localSession.member_id,
          localSession.member_token,
        );
        if (!isCurrent()) return;
        if (!fresh) {
          clearSession();
          setLoadError(t("chatSessionExpired"));
          setLoading(false);
          return;
        }
        saveSession(fresh);
        setSession(fresh);
        setForm(defaultFormState(fresh));
        const rows = await listMembers(fresh);
        if (!isCurrent()) return;
        setMembers(rows);
      } catch (err) {
        if (isCurrent()) {
          setLoadError(humanizeError(err, language) || t("chatLoadFailed"));
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [language, router, t]);

  const refreshItems = useCallback(async (options?: { background?: boolean }) => {
    if (!session || resolvingAssignee) return;
    const background = options?.background ?? false;
    if (background && Date.now() < refreshRetryRef.current.retryAt) return;
    if (background && itemsRequestPendingRef.current) return;
    const isCurrent = readRequestsRef.current.items.begin();
    itemsRequestPendingRef.current = true;
    if (!background) setItemsLoading(true);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new Error("network_offline");
      }
      const todayStart = startOfDay(new Date());
      const todayEnd = addDays(todayStart, 1);
      const shouldReuseRangeForToday =
        range.start.getTime() === todayStart.getTime() &&
        range.end.getTime() === todayEnd.getTime() &&
        !hasActiveFilters;
      // A stale member link must not silently broaden the calendar to everyone.
      const rowsPromise = assigneeUnavailable ? Promise.resolve([]) : searchScheduleItems(session, {
        rangeStart: range.start,
        rangeEnd: range.end,
        query: debouncedSearchText,
        assigneeMemberId:
          assigneeFilter === "all" ? null : assigneeFilter,
        itemType: typeFilter === "all" ? null : typeFilter,
        visibility: visibilityFilter === "all" ? null : visibilityFilter,
        limit: 300,
      });
      const todayRowsPromise = shouldReuseRangeForToday
        ? rowsPromise
        : listScheduleItems(session, todayStart, todayEnd);
      const [rows, todayRows] = await Promise.all([
        rowsPromise,
        todayRowsPromise,
      ]);
      if (!isCurrent()) return;
      refreshRetryRef.current = { failures: 0, retryAt: 0, noticeShown: false };
      setRangeFailed(false);
      setItems(rows);
      setMyTodayItems(todayRows);
      const currentSelectedId = detailTargetIdRef.current;
      if (currentSelectedId) {
        const refreshed =
          rows.find((item) => item.id === currentSelectedId) ??
          todayRows.find((item) => item.id === currentSelectedId) ??
          null;
        if (refreshed) setSelectedItem(refreshed);
      }
    } catch (err) {
      if (!isCurrent()) return;
      if (!background) setRangeFailed(true);
      const retry = refreshRetryRef.current;
      retry.failures = Math.min(retry.failures + 1, 3);
      retry.retryAt =
        Date.now() + SCHEDULE_FALLBACK_POLL_MS * 2 ** (retry.failures - 1);
      if (!background || !retry.noticeShown) {
        retry.noticeShown = true;
        const message = humanizeError(err, language);
        if (background && isNetworkError(err)) {
          toast.info(message);
        } else {
          toast.error(message);
        }
      }
    } finally {
      if (isCurrent()) {
        itemsRequestPendingRef.current = false;
        setItemsLoading(false);
      }
    }
  }, [
    assigneeFilter,
    assigneeUnavailable,
    debouncedSearchText,
    hasActiveFilters,
    language,
    range.end,
    range.start,
    resolvingAssignee,
    session,
    toast,
    typeFilter,
    visibilityFilter,
  ]);

  const clearItemParam = useCallback(() => {
    setQueryItemId(null);
  }, []);

  const notifyScheduleCollaboration = useCallback(
    (
      scheduleItemId: string,
      eventType: ScheduleCollaborationNotifyType,
      contextEventId?: string | null,
    ) => {
      if (!session) return;
      void sendScheduleCollaborationNotification(
        session,
        scheduleItemId,
        eventType,
        contextEventId ?? null,
      );
    },
    [session],
  );

  const refreshCollaboration = useCallback(
    async (scheduleItemId: string, options?: { silent?: boolean }) => {
      if (!session || !scheduleItemId || !isUuid(scheduleItemId)) return;
      if (detailTargetIdRef.current !== scheduleItemId) return;
      const isLatest = readRequestsRef.current.collaboration.begin();
      const isCurrent = () => isLatest() && detailTargetIdRef.current === scheduleItemId;
      setCollaborationLoading(true);
      try {
        const data = await getScheduleCollaboration(session, scheduleItemId);
        if (!isCurrent()) return;
        setCollaboration(data);
      } catch (err) {
        if (!isCurrent()) return;
        if (options?.silent) return;
        setCollaboration(null);
        toast.error(humanizeError(err, language) || t("scheduleItemUnavailable"));
      } finally {
        if (isCurrent()) setCollaborationLoading(false);
      }
    },
    [language, session, t, toast],
  );

  const refreshContextEvents = useCallback(
    async (scheduleItemId: string, options?: { silent?: boolean }) => {
      if (!session || !scheduleItemId || !isUuid(scheduleItemId)) return;
      if (detailTargetIdRef.current !== scheduleItemId) return;
      const isLatest = readRequestsRef.current.context.begin();
      const isCurrent = () => isLatest() && detailTargetIdRef.current === scheduleItemId;
      setContextEventsLoading(true);
      try {
        const rows = await listScheduleContextEvents(session, scheduleItemId);
        if (!isCurrent()) return;
        setContextEvents(rows);
      } catch (err) {
        if (!isCurrent()) return;
        if (options?.silent) return;
        setContextEvents([]);
        toast.error(humanizeError(err, language) || t("scheduleItemUnavailable"));
      } finally {
        if (isCurrent()) setContextEventsLoading(false);
      }
    },
    [language, session, t, toast],
  );

  const refreshReminderStatus = useCallback(
    async (scheduleItemId: string, options?: { silent?: boolean }) => {
      if (!session || !scheduleItemId || !isUuid(scheduleItemId)) return;
      if (detailTargetIdRef.current !== scheduleItemId) return;
      const isLatest = readRequestsRef.current.reminder.begin();
      const isCurrent = () => isLatest() && detailTargetIdRef.current === scheduleItemId;
      setReminderStatusLoading(true);
      try {
        const data = await getScheduleReminderStatus(session, scheduleItemId);
        if (!isCurrent()) return;
        setReminderStatus(data);
      } catch (err) {
        if (!isCurrent()) return;
        setReminderStatus(null);
        if (!options?.silent) {
          toast.error(humanizeError(err, language));
        }
      } finally {
        if (isCurrent()) setReminderStatusLoading(false);
      }
    },
    [language, session, toast],
  );

  const openScheduleItem = useCallback(
    async (scheduleItemId: string, updateUrl = true) => {
      if (!session || !scheduleItemId) return;
      if (!isUuid(scheduleItemId)) {
        clearItemParam();
        toast.error(t("scheduleItemUnavailable"));
        return;
      }
      const changingItem = detailTargetIdRef.current !== scheduleItemId;
      if (changingItem) invalidateDetailReads();
      else readRequestsRef.current.backgroundDetail.invalidate();
      detailTargetIdRef.current = scheduleItemId;
      detailOpeningRef.current = true;
      const isLatest = readRequestsRef.current.detail.begin();
      const isCurrent = () => isLatest() && detailTargetIdRef.current === scheduleItemId;
      if (changingItem) {
        setCollaboration(null);
        setContextEvents([]);
        setReminderStatus(null);
        setCollaborationLoading(false);
        setContextEventsLoading(false);
        setReminderStatusLoading(false);
        setCommentText("");
        setContextVisibility("family");
        setContextRecipientId("");
        setDeclineNote("");
        setShowDeclineNote(false);
        setEditScope("single");
        setDeleteScope("single");
        editModeRef.current = false;
        setEditMode(false);
      }
      if (updateUrl) {
        setQueryItemId(scheduleItemId);
      }

      const cached =
        items.find((item) => item.id === scheduleItemId) ??
        myTodayItems.find((item) => item.id === scheduleItemId) ??
        null;
      if (changingItem) setSelectedItem(cached);

      setDetailLoading(true);
      try {
        const fresh = await getScheduleItem(session, scheduleItemId);
        if (!isCurrent()) return;
        if (!fresh) {
          detailTargetIdRef.current = null;
          setSelectedItem(null);
          setEditMode(false);
          clearItemParam();
          toast.error(t("scheduleItemUnavailable"));
          return;
        }
        setSelectedItem(fresh);
        if (!editModeRef.current) setEditForm(formStateFromItem(fresh));
        await Promise.all([
          refreshCollaboration(fresh.id),
          refreshContextEvents(fresh.id),
          refreshReminderStatus(fresh.id),
        ]);
        if (!isCurrent()) return;
      } catch (err) {
        if (!isCurrent()) return;
        detailTargetIdRef.current = null;
        setSelectedItem(null);
        toast.error(humanizeError(err, language) || t("scheduleItemUnavailable"));
        clearItemParam();
      } finally {
        if (isLatest()) {
          detailOpeningRef.current = false;
          setDetailLoading(false);
        }
      }
    },
    [
      clearItemParam,
      items,
      invalidateDetailReads,
      language,
      myTodayItems,
      refreshCollaboration,
      refreshContextEvents,
      refreshReminderStatus,
      session,
      t,
      toast,
    ],
  );

  const closeDetails = useCallback(() => {
    invalidateDetailReads();
    setSelectedItem(null);
    setCollaboration(null);
    setContextEvents([]);
    setReminderStatus(null);
    setEditMode(false);
    setDetailLoading(false);
    setCollaborationLoading(false);
    setContextEventsLoading(false);
    setReminderStatusLoading(false);
    clearItemParam();
  }, [clearItemParam, invalidateDetailReads]);

  const refreshSelectedScheduleDetail = useCallback(
    async (scheduleItemId: string) => {
      if (!session || !scheduleItemId || !isUuid(scheduleItemId)) return;
      if (detailOpeningRef.current || detailTargetIdRef.current !== scheduleItemId) return;
      const isLatest = readRequestsRef.current.backgroundDetail.begin();
      const isCurrent = () => isLatest() && detailTargetIdRef.current === scheduleItemId;
      try {
        const fresh = await getScheduleItem(session, scheduleItemId);
        if (!isCurrent()) return;
        if (!fresh) {
          closeDetails();
          return;
        }
        setSelectedItem(fresh);
        await Promise.all([
          refreshCollaboration(fresh.id, { silent: true }),
          refreshContextEvents(fresh.id, { silent: true }),
          refreshReminderStatus(fresh.id, { silent: true }),
        ]);
      } catch {
        // Background fallback refresh should not interrupt the schedule UI.
      }
    },
    [closeDetails, refreshCollaboration, refreshContextEvents, refreshReminderStatus, session],
  );

  const scheduleRefresh = useCallback(
    (force = false) => {
      pendingScheduleRefreshRef.current = true;

      if (
        !force &&
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }

      if (scheduleRefreshTimerRef.current) {
        clearTimeout(scheduleRefreshTimerRef.current);
      }

      scheduleRefreshTimerRef.current = setTimeout(() => {
        pendingScheduleRefreshRef.current = false;
        scheduleRefreshTimerRef.current = null;
        void refreshItems({ background: true });
        const currentSelectedId = selectedItemIdRef.current;
        if (currentSelectedId) {
          void refreshSelectedScheduleDetail(currentSelectedId);
        }
      }, 180);
    },
    [refreshItems, refreshSelectedScheduleDetail],
  );

  useEffect(() => {
    void refreshItems();
    const gate = readRequestsRef.current.items;
    return () => {
      gate.invalidate();
      itemsRequestPendingRef.current = false;
      if (scheduleRefreshTimerRef.current) {
        clearTimeout(scheduleRefreshTimerRef.current);
        scheduleRefreshTimerRef.current = null;
      }
    };
  }, [refreshItems]);

  useEffect(() => {
    if (!session || !queryItemId) return;
    if (detailTargetIdRef.current === queryItemId) return;
    void openScheduleItem(queryItemId, false);
  }, [openScheduleItem, queryItemId, session]);

  useEffect(() => {
    return () => {
      if (scheduleRefreshTimerRef.current) {
        clearTimeout(scheduleRefreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!session) return;

    const refreshVisiblePage = () => {
      if (document.visibilityState === "visible") scheduleRefresh(true);
    };
    const handleOnline = () => {
      refreshRetryRef.current.retryAt = 0;
      refreshVisiblePage();
    };
    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data as ScheduleReminderMessage | null;
      if (!data || data.type !== "family-chat:schedule-reminder") return;
      if (data.familyId && data.familyId !== session.family_id) return;
      if (data.scheduleItemId) {
        void openScheduleItem(data.scheduleItemId);
        return;
      }
      scheduleRefresh(true);
    };

    window.addEventListener("focus", refreshVisiblePage);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", refreshVisiblePage);
    navigator.serviceWorker?.addEventListener(
      "message",
      handleServiceWorkerMessage,
    );

    return () => {
      window.removeEventListener("focus", refreshVisiblePage);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", refreshVisiblePage);
      navigator.serviceWorker?.removeEventListener(
        "message",
        handleServiceWorkerMessage,
      );
    };
  }, [openScheduleItem, scheduleRefresh, session]);

  useEffect(() => {
    if (!session || !isSupabaseConfigured()) return;

    const sb = getSupabase();
    const channel = sb
      .channel(`schedule-events:${session.member_id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "family_schedule_events",
          filter: `recipient_member_id=eq.${session.member_id}`,
        },
        (payload) => {
          const row = payload.new as ScheduleRealtimeEvent;
          if (row.family_id && row.family_id !== session.family_id) return;

          const eventId =
            row.id ??
            `${row.schedule_item_id ?? "unknown"}:${row.event_type ?? "event"}:${
              payload.commit_timestamp ?? Date.now()
            }`;
          const seen = seenScheduleEventIdsRef.current;
          if (seen.has(eventId)) return;
          seen.add(eventId);
          if (seen.size > 500) seen.clear();

          scheduleRefresh(false);
        },
      )
      .subscribe((status) => {
        if (
          (status === "CHANNEL_ERROR" || status === "TIMED_OUT") &&
          !syncWarningShownRef.current
        ) {
          syncWarningShownRef.current = true;
          toast.error(t("scheduleSyncUnavailable"));
          scheduleRefresh(true);
        }
      });

    return () => {
      void sb.removeChannel(channel);
    };
  }, [scheduleRefresh, session, t, toast]);

  useEffect(() => {
    if (!session) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") scheduleRefresh(false);
    }, SCHEDULE_FALLBACK_POLL_MS);
    return () => window.clearInterval(interval);
  }, [scheduleRefresh, session]);

  useEffect(() => {
    if (!session || form.assigneeMemberId) return;
    setForm((current) => ({
      ...current,
      assigneeMemberId: session.member_id,
    }));
  }, [form.assigneeMemberId, session]);

  const createDirty = showForm && createOrigin !== JSON.stringify(form);
  const editDirty = editMode && (editOrigin !== JSON.stringify(editForm) || editScope !== "single");
  const hasDraft = createDirty || editDirty || (!!selectedItem && !!(commentText || declineNote));
  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDraft]);

  function mayDiscard(changed: boolean) {
    return !changed || window.confirm(t("scheduleDiscardBody"));
  }

  function cancelCreate() {
    if (pendingWrites.current.has("create") || !mayDiscard(createDirty)) return;
    setShowForm(false);
    requestAnimationFrame(() => {
      if (!newButton.current) return;
      newButton.current.focus({ preventScroll: true });
      window.scrollTo({ top: previousScroll.current });
    });
  }

  function checkForm(draft: ScheduleFormState) {
    const error = scheduleInputIssue(draft, activeMembers);
    if (!error) return true;
    toast.error(t(error));
    document.querySelector<HTMLElement>('[data-schedule-fields] [aria-invalid="true"]')?.focus();
    return false;
  }

  async function handleCreate() {
    if (!session || !checkForm(form)) return;
    const writeKey = "create";
    if (!beginWrite(writeKey)) return;
    try {
      const startsAt = localDateTimeToIso(form.date, form.time);
      const endsAt =
        form.endDate && form.endTime
          ? localDateTimeToIso(form.endDate, form.endTime)
          : null;
      const remindAt = reminderToIso(form.reminderOffsets, startsAt);
      const assigneeMemberId = form.assigneeMemberId || session.member_id;
      const createdItemId = await createScheduleItem(session, {
        title: form.title,
        note: form.note,
        item_type: form.itemType,
        visibility: form.visibility,
        starts_at: startsAt,
        ends_at: endsAt,
        remind_at: remindAt,
        reminder_offsets: form.reminderOffsets,
        recurrence_rule: form.recurrenceRule,
        assignee_member_id: assigneeMemberId,
      });
      const creationNotification = resolveScheduleCreationNotification({
        creator_member_id: session.member_id,
        assignee_member_id: assigneeMemberId,
        visibility: form.visibility,
      });
      if (creationNotification) {
        notifyScheduleCollaboration(createdItemId, creationNotification);
      }
      setShowForm(false);
      setForm(defaultFormState(session));
      toast.success(t("scheduleCreateSuccess"));
      await refreshItems();
    } catch (err) {
      toast.error(humanizeError(err, language) || t("scheduleCreateFailed"));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleToggleStatus(item: ScheduleItem) {
    if (!session) return;
    const nextStatus = item.status === "done" ? "active" : "done";
    const writeKey = item.id;
    if (!beginWrite(writeKey)) return;
    try {
      await setScheduleItemStatus(session, item.id, nextStatus);
      await refreshItems();
    } catch (err) {
      toast.error(humanizeError(err, language) || t("scheduleUpdateFailed"));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleSaveEdit() {
    if (!session || !selectedItem || !checkForm(editForm)) return;
    const visit = detailVisitRef.current;
    const writeKey = `edit:${selectedItem.id}`;
    if (!beginWrite(writeKey)) return;
    try {
      const startsAt = localDateTimeToIso(editForm.date, editForm.time);
      const endsAt =
        editForm.endDate && editForm.endTime
          ? localDateTimeToIso(editForm.endDate, editForm.endTime)
          : null;
      const remindAt = reminderToIso(editForm.reminderOffsets, startsAt);
      const scope = selectedItem.recurrence_group_id ? editScope : "single";
      const assigneeChanged =
        editForm.assigneeMemberId &&
        editForm.assigneeMemberId !== selectedItem.assignee_member_id;
      const previousRecurrence = selectedItem.recurrence_rule ?? "none";
      const recurrenceChanged = editForm.recurrenceRule !== previousRecurrence;
      const payload = {
        id: selectedItem.id,
        title: editForm.title,
        note: editForm.note,
        item_type: editForm.itemType,
        visibility: editForm.visibility,
        starts_at: startsAt,
        ends_at: endsAt,
        remind_at: remindAt,
        reminder_offsets: editForm.reminderOffsets,
        recurrence_rule: editForm.recurrenceRule,
        assignee_member_id: editForm.assigneeMemberId || session.member_id,
        recurrence_scope: scope,
      };
      const savedItemId = recurrenceChanged
        ? await replaceScheduleItemRecurrence(session, payload)
        : (await updateScheduleItem(session, payload), selectedItem.id);
      await refreshItems();
      if (detailVisitRef.current === visit && detailTargetIdRef.current === selectedItem.id) {
        editModeRef.current = false;
        setEditMode(false);
        await openScheduleItem(savedItemId, false);
      }
      if (assigneeChanged) {
        notifyScheduleCollaboration(savedItemId, "assigned");
      }
      toast.success(t("scheduleSaveSuccess"));
    } catch (err) {
      toast.error(humanizeError(err, language) || t("scheduleUpdateFailed"));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleSnoozeReminder(deliveryId: string, minutes: 5 | 10 | 30) {
    if (!session || !selectedItem) return;
    const writeKey = `snooze:${deliveryId}:${minutes}`;
    if (!beginWrite(writeKey)) return;
    try {
      await snoozeScheduleReminder(session, deliveryId, minutes);
      await refreshReminderStatus(selectedItem.id);
      toast.success(t("scheduleReminderSnoozed"));
    } catch (err) {
      toast.error(humanizeError(err, language) || t("scheduleUpdateFailed"));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleDelete(
    item: ScheduleItem,
    recurrenceScope: ScheduleRecurrenceScope = "single",
  ) {
    if (!session) return;
    const ok = await dialog.confirm({
      title: t("scheduleDelete"),
      message: [
        t("scheduleDeleteConfirm", { title: item.title }),
        item.recurrence_group_id ? t(recurrenceScope === "single" ? "scheduleScopeSingle" :
          recurrenceScope === "future" ? "scheduleScopeFuture" : "scheduleScopeAll") : null,
      ].filter(Boolean).join(" · "),
      confirmLabel: t("scheduleDelete"),
      danger: true,
    });
    if (!ok) return;

    const writeKey = item.id;
    if (!beginWrite(writeKey)) return;
    try {
      await deleteScheduleItem(session, item.id, recurrenceScope);
      await refreshItems();
      if (detailTargetIdRef.current === item.id) {
        closeDetails();
      }
      toast.success(t("scheduleDeleteSuccess"));
    } catch (err) {
      toast.error(humanizeError(err, language) || t("scheduleDeleteFailed"));
    } finally {
      endWrite(writeKey);
    }
  }

  // The label and every submission use the same explicit choice, even after a refresh.
  const contextRecipientOptions = selectedItem && session
    ? activeMembers.filter((member) =>
        member.id !== session.member_id &&
        (selectedItem.visibility === "family" ||
          member.id === selectedItem.creator_member_id ||
          member.id === selectedItem.assignee_member_id))
    : [];
  const contextRecipient = contextVisibility === "private"
    ? contextRecipientOptions.find((member) => member.id === contextRecipientId)
    : undefined;
  const recipientUnavailable = contextVisibility === "private" && !contextRecipient;

  // Bind deferred location and audio results to the exact detail visit
  // and recipient. A changed or invalid audience cancels the pending send.
  const recordAudience = useRef<string | null>(null);
  const currentAudience = selectedItem && session && !recipientUnavailable
    ? JSON.stringify([session.family_id, session.member_id, selectedItem.id,
        selectedItem.visibility, contextVisibility, contextRecipient?.id ?? null])
    : null;
  useLayoutEffect(() => {
    recordAudience.current = currentAudience;
    return () => { recordAudience.current = null; };
  }, [currentAudience]);

  async function exitPrivateRecord() {
    const visit = detailVisitRef.current;
    if (commentText) {
      const confirmed = await dialog.confirm({
        title: t("whisperDiscard"),
        message: t("whisperDiscardConfirm"),
        confirmLabel: t("whisperDiscard"),
        cancelLabel: t("commonCancel"),
        danger: true,
      });
      if (!confirmed || detailVisitRef.current !== visit) return;
      setCommentText("");
    }
    setContextRecipientId("");
    setContextVisibility("family");
  }

  async function handleAddComment() {
    if (!session || !selectedItem || recipientUnavailable) return;
    const visit = detailVisitRef.current;
    if (!commentText.trim()) return;
    // Identical text typed again while a send is pending is a new draft.
    const submittedRevision = commentRevision.current;
    const writeKey = `comment:${selectedItem.id}`;
    if (!beginWrite(writeKey)) return;
    try {
      const contextEventId = await createScheduleContextEvent(session, {
        schedule_item_id: selectedItem.id,
        event_type: "text",
        visibility: contextVisibility,
        recipient_member_id: contextRecipient?.id ?? null,
        text_content: commentText.trim(),
      });
      if (detailVisitRef.current === visit && detailTargetIdRef.current === selectedItem.id &&
          commentRevision.current === submittedRevision) {
        setCommentText("");
      }
      await refreshContextEvents(selectedItem.id);
      notifyScheduleCollaboration(
        selectedItem.id,
        "commented",
        contextEventId,
      );
      toast.success(t("scheduleCommentSuccess"));
    } catch (err) {
      toast.error(humanizeError(err, language));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleAddLocationRecord() {
    if (!session || !selectedItem || recipientUnavailable || !currentAudience) return;
    const visit = detailVisitRef.current;
    const writeKey = `comment:${selectedItem.id}`;
    if (!beginWrite(writeKey)) return;
    try {
      const fix = await getCurrentLocation();
      if (visit !== detailVisitRef.current || recordAudience.current !== currentAudience) {
        toast.info(t("recordAudienceChanged"));
        return;
      }
      const contextEventId = await createScheduleContextEvent(session, {
        schedule_item_id: selectedItem.id,
        event_type: "location",
        visibility: contextVisibility,
        recipient_member_id: contextRecipient?.id ?? null,
        latitude: fix.latitude,
        longitude: fix.longitude,
        location_label: t("messageLocationShared"),
      });
      await refreshContextEvents(selectedItem.id);
      notifyScheduleCollaboration(
        selectedItem.id,
        "commented",
        contextEventId,
      );
      toast.success(t("scheduleCommentSuccess"));
    } catch (err) {
      toast.error(humanizeError(err, language) || t("chatLocationError"));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleAddAudioRecord(
    blob: Blob,
    mimeType: string,
    durationMs: number,
    signal?: AbortSignal,
  ) {
    if (!session || !selectedItem || recipientUnavailable || !currentAudience || signal?.aborted) return;
    const visit = detailVisitRef.current;
    const writeKey = `comment:${selectedItem.id}`;
    if (!beginWrite(writeKey)) return;
    try {
      const url = await uploadChatAudio(session, blob, mimeType, signal);
      if (signal?.aborted) return;
      if (visit !== detailVisitRef.current || currentAudience !== recordAudience.current) {
        toast.info(t("recordAudienceChanged"));
        return;
      }
      const contextEventId = await createScheduleContextEvent(session, {
        schedule_item_id: selectedItem.id,
        event_type: "audio",
        visibility: contextVisibility,
        recipient_member_id: contextRecipient?.id ?? null,
        audio_url: url,
        audio_duration_ms: durationMs,
      });
      // A committed record still needs its notification when the drawer closes.
      notifyScheduleCollaboration(
        selectedItem.id,
        "commented",
        contextEventId,
      );
      if (signal?.aborted) return;
      await refreshContextEvents(selectedItem.id);
      if (signal?.aborted) return;
      toast.success(t("scheduleCommentSuccess"));
    } catch (err) {
      if (signal?.aborted) return;
      toast.error(humanizeError(err, language) || t("inputAudioSendFailed"));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (!session || !selectedItem) return;
    const ok = await dialog.confirm({
      title: t("scheduleDelete"),
      message: t("scheduleCommentDeleteConfirm"),
      danger: true,
    });
    if (!ok) return;

    const writeKey = `comment-delete:${commentId}`;
    if (!beginWrite(writeKey)) return;
    try {
      await deleteScheduleContextEvent(session, commentId);
      await refreshContextEvents(selectedItem.id);
      toast.success(t("scheduleCommentDeleted"));
    } catch (err) {
      toast.error(humanizeError(err, language));
    } finally {
      endWrite(writeKey);
    }
  }

  async function handleRespondAssignment(response: "accepted" | "declined") {
    if (!session || !selectedItem) return;
    const visit = detailVisitRef.current;
    const writeKey = `response:${selectedItem.id}`;
    if (!beginWrite(writeKey)) return;
    try {
      await respondScheduleAssignment(
        session,
        selectedItem.id,
        response,
        response === "declined" ? declineNote : null,
      );
      if (detailVisitRef.current === visit && detailTargetIdRef.current === selectedItem.id) {
        setDeclineNote("");
        setShowDeclineNote(false);
        await openScheduleItem(selectedItem.id, false);
      }
      scheduleRefresh(true);
      notifyScheduleCollaboration(selectedItem.id, response);
      toast.success(t("scheduleRespondSuccess"));
    } catch (err) {
      toast.error(humanizeError(err, language));
    } finally {
      endWrite(writeKey);
    }
  }

  function handlePreviousRange() {
    setSelectedDate((current) => shiftDateForView(current, viewMode, -1));
  }

  function handleNextRange() {
    setSelectedDate((current) => shiftDateForView(current, viewMode, 1));
  }

  function handleViewModeChange(mode: ScheduleViewMode) {
    setShowForm(false);
    setViewMode(mode);
  }

  function handleTodayRange() {
    setSelectedDate(startOfDay(new Date()));
  }

  function handleSelectDay(date: Date) {
    setSelectedDate(startOfDay(date));
    setViewMode("day");
  }

  function handleQuickAdd(date: Date = selectedDate) {
    if (!session) return;
    const initial = defaultFormStateForDate(session, date);
    previousScroll.current = window.scrollY;
    setForm(initial);
    setCreateOrigin(JSON.stringify(initial));
    setShowForm(true);
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-schedule-fields] input")?.focus({ preventScroll: true }));
  }

  function handleClearFilters() {
    setOpenOnly(false);
    setSearchText("");
    setDebouncedSearchText("");
    setAssigneeFilter("all");
    setTypeFilter("all");
    setVisibilityFilter("all");
  }

  if (loading) {
    return <AppLoading tone="schedule" message={t("commonLoading")} />;
  }

  if (loadError) {
    return (
      <div className="app-page">
        <div className="section-card text-center">
          <h1 className="text-lg font-bold text-slate-900">
            {t("scheduleTitle")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">{loadError}</p>
          <Link href="/" className="btn-primary mt-5">
            {t("chatBackHome")}
          </Link>
        </div>
      </div>
    );
  }

  if (!session) return null;

  return (
    <div className="app-page schedule-page">
      <header className="mb-3 flex items-center gap-2">
        <Link
          href={origin?.href ?? "/chat"}
          onNavigate={(event) => {
            if (pendingWrites.current.has("create") || !mayDiscard(createDirty)) event.preventDefault();
          }}
          className="tool-icon-button !bg-white"
          aria-label={t(origin?.label ?? "commonBackToChat")}
        >
          <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="page-title truncate">
            {t("scheduleTitle")}
          </h1>
          <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-slate-600">
            <span className="truncate">{session.family_name}</span>
            <span className="shrink-0">
              · {t("scheduleTodayPendingCount", { count: myOpenTodayItems.length })}
            </span>
          </p>
        </div>
        {!showForm ? (
          <button
            type="button"
            className="native-press inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-600"
            aria-expanded={searchOpen}
            aria-label={t("scheduleSearch")}
            onClick={() => setSearchOpen((open) => !open)}
          >
            <MagnifyingGlassIcon className="h-5 w-5" aria-hidden="true" />
            {hasActiveFilters || openOnly ? t("scheduleFiltersActive") : t("scheduleSearchShort")}
          </button>
        ) : null}
        <button
          type="button"
          className="tool-icon-button"
          ref={newButton}
          disabled={busy === "create"}
          aria-label={showForm ? t("commonCancel") : t("scheduleNew")}
          title={showForm ? t("commonCancel") : t("scheduleNew")}
          onClick={() => {
            if (showForm) {
              cancelCreate();
              return;
            }
            handleQuickAdd(selectedDate);
          }}
        >
          {showForm ? <XMarkIcon className="tool-icon" aria-hidden="true" /> : <PlusIcon className="h-8 w-8" aria-hidden="true" />}
        </button>
      </header>

      {!showForm ? (
        <>
          {searchOpen ? (
            <ScheduleFilters
              searchText={searchText}
              assigneeFilter={assigneeFilter}
              assigneeUnavailable={assigneeUnavailable}
              typeFilter={typeFilter}
              visibilityFilter={visibilityFilter}
              members={activeMembers}
              hasActiveFilters={hasActiveFilters || openOnly}
              openOnly={openOnly}
              onToggleOpenOnly={() => setOpenOnly((value) => !value)}
              currentMemberId={session.member_id}
              matchCount={assigneeUnavailable || itemsLoading || rangeFailed ? null : visibleItems.length}
              open={filtersOpen}
              t={t}
              onSearchTextChange={setSearchText}
              onAssigneeFilterChange={setAssigneeFilter}
              onTypeFilterChange={setTypeFilter}
              onVisibilityFilterChange={setVisibilityFilter}
              onToggleOpen={() => setFiltersOpen((current) => !current)}
              onClear={handleClearFilters}
            />
          ) : null}

          {!searchOpen && !assigneeUnavailable && myOpenTodayItems.length > 0 &&
            !(viewMode === "day" && toDateKey(selectedDate) === toDateKey(new Date()) && !hasActiveFilters) && (
            <MyTodaySection items={myOpenTodayItems} t={t} language={language} onOpen={openScheduleItem} />
          )}

          <ScheduleRangeControl
            viewMode={viewMode}
            selectedDate={selectedDate}
            t={t}
            language={language}
            onViewModeChange={handleViewModeChange}
            onSelectDate={setSelectedDate}
            onPrevious={handlePreviousRange}
            onNext={handleNextRange}
            onToday={handleTodayRange}
          />
        </>
      ) : null}

      {showForm ? (
        <section className="section-card mb-4 flex flex-col gap-3">
          <h2 className="text-base font-semibold">{t("scheduleNew")}</h2>
          <ScheduleFields currentMemberId={session.member_id} form={form} members={activeMembers} t={t} onChange={setForm} disabled={busy === "create"} />
          <div className="schedule-form-actions">
            <button type="button" className="btn-ghost" disabled={busy === "create"} onClick={cancelCreate}>
              {t("commonCancel")}
            </button>
            <button type="button" className="btn-primary" disabled={busy === "create"} aria-busy={busy === "create"}
              onClick={handleCreate}>
              {busy === "create" ? t("commonLoading") : t("scheduleCreate")}
            </button>
          </div>
        </section>
      ) : null}

      <section hidden={showForm} className={showForm ? "hidden" : "flex flex-col gap-3"} aria-busy={itemsLoading}>
        {!assigneeUnavailable && !itemsLoading && !rangeFailed && items.length >= 300 ? (
          <p className="warning-note">{t("scheduleOverflow")}</p>
        ) : null}
        {!searchOpen && (hasActiveFilters || openOnly) ? (
          <div className="flex items-center justify-between gap-1 px-1 text-sm text-slate-600">
            <span>{t("scheduleFiltersActive")}</span>
            <button type="button" onClick={handleClearFilters} className="btn-ghost">{t("scheduleClearFilters")}</button>
          </div>
        ) : null}
        {assigneeUnavailable ? (
          <p role="status" className="warning-note">{t("scheduleMemberUnavailable")}</p>
        ) : itemsLoading ? (
          <div role="status" className="status-note">{t("commonLoading")}</div>
        ) : rangeFailed ? (
          <div role="alert" className="error-note flex flex-wrap items-center justify-between gap-2">
            {t("scheduleRangeError")}
            <button type="button" className="btn-secondary" onClick={() => void refreshItems()}>{t("chatRetry")}</button>
          </div>
        ) : viewMode === "month" ? (
          <MonthView
            groupedItems={groupedItems}
            visibleDays={monthCalendarDays}
            selectedDate={selectedDate}
            t={t}
            language={language}
            onSelectDay={handleSelectDay}
            onOpen={openScheduleItem}
          />
        ) : viewMode === "week" ? (
          <WeekView
            onSelectDay={handleSelectDay}
            onQuickAdd={handleQuickAdd}
            groupedItems={groupedItems}
            visibleDays={visibleDays}
            session={session}
            busy={busy}
            t={t}
            language={language}
            onOpen={openScheduleItem}
            onToggle={handleToggleStatus}
            onDelete={handleDelete}
          />
        ) : (
          <DayView
            items={visibleItems}
            session={session}
            busy={busy}
            hasActiveFilters={hasActiveFilters || openOnly}
            t={t}
            language={language}
            onOpen={openScheduleItem}
            onQuickAdd={() => handleQuickAdd(selectedDate)}
            onToggle={handleToggleStatus}
            onDelete={handleDelete}
          />
        )}
      </section>

      {selectedItem ? (
        <ScheduleDetailPanel
          item={selectedItem}
          members={activeMembers}
          session={session}
          busy={busy}
          detailLoading={detailLoading}
          collaboration={collaboration}
          collaborationLoading={collaborationLoading}
          contextEvents={contextEvents}
          contextEventsLoading={contextEventsLoading}
          reminderStatus={reminderStatus}
          reminderStatusLoading={reminderStatusLoading}
          commentText={commentText}
          contextVisibility={contextVisibility}
          contextRecipientOptions={contextRecipientOptions}
          selectedContextRecipient={contextRecipient}
          onExitWhisper={exitPrivateRecord}
          declineNote={declineNote}
          showDeclineNote={showDeclineNote}
          editMode={editMode}
          editForm={editForm}
          editScope={editScope}
          deleteScope={deleteScope}
          t={t}
          language={language}
          onClose={() => {
            if (!pendingWrites.current.has("edit:" + selectedItem.id) &&
                mayDiscard(Boolean(editDirty || commentText || declineNote))) closeDetails();
          }}
          onCommentTextChange={(value) => {
            commentRevision.current++;
            setCommentText(value);
          }}
          onContextVisibilityChange={setContextVisibility}
          onContextRecipientChange={setContextRecipientId}
          onDeclineNoteChange={setDeclineNote}
          onShowDeclineNoteChange={setShowDeclineNote}
          onAddComment={handleAddComment}
          onAddLocation={handleAddLocationRecord}
          onAddAudio={handleAddAudioRecord}
          onDeleteComment={handleDeleteComment}
          onRespondAssignment={handleRespondAssignment}
          onEdit={() => {
            const initial = formStateFromItem(selectedItem, reminderStatus);
            setEditOrigin(JSON.stringify(initial));
            setEditForm(initial);
            setEditScope("single");
            editModeRef.current = true;
            setEditMode(true);
          }}
          onCancelEdit={() => {
            if (pendingWrites.current.has(`edit:${selectedItem.id}`) || !mayDiscard(editDirty)) return;
            editModeRef.current = false;
            setEditMode(false);
          }}
          onEditFormChange={(next) => {
            setEditForm(next);
            if (
              selectedItem.recurrence_group_id &&
              next.recurrenceRule !== (selectedItem.recurrence_rule ?? "none") &&
              editScope === "single"
            ) {
              setEditScope("future");
            }
          }}
          onEditScopeChange={setEditScope}
          onDeleteScopeChange={setDeleteScope}
          onSaveEdit={handleSaveEdit}
          onSnoozeReminder={handleSnoozeReminder}
          onToggle={() => handleToggleStatus(selectedItem)}
          onDelete={() => handleDelete(selectedItem, deleteScope)}
        />
      ) : null}
    </div>
  );
}

function ScheduleCard({
  item,
  session,
  busy,
  t,
  language,
  onOpen,
  onToggle,
  onDelete,
}: {
  item: ScheduleItem;
  session: LocalSession;
  busy: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const canToggle = canSetScheduleItemStatus(item, session);
  const canDelete = canManageScheduleItem(item, session);
  const done = item.status === "done";
  const hasReminder = Boolean(item.remind_at);
  const tone = scheduleToneClasses(item);

  return (
    <article
      className={`relative overflow-hidden rounded-[18px] bg-white px-3 pb-1 pl-4 pt-3 ring-1 transition ${tone.cardRing}`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-1 ${tone.accent}`}
      />
      <div className="flex items-start gap-3">
        <div className="min-w-12 max-w-[29%] shrink-0 text-center tabular-nums">
          <div className={`text-base font-bold leading-5 ${tone.time}`}>
            {formatTime(item.starts_at, language)}
          </div>
          <div className="mt-0.5 text-xs text-slate-600">
            {formatDate(item.starts_at, language)}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start gap-2">
            <h2
              className={`min-w-0 flex-1 break-words text-base font-semibold leading-5 ${
                done ? "line-through text-slate-500" : "text-slate-900"
              }`}
            >
              <button
                type="button"
                className="text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-600"
                onClick={onOpen}
              >
                {item.title}
              </button>
            </h2>
            {item.visibility === "private" ? <LockBadge /> : null}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className={`rounded-full px-2 py-1 font-semibold ring-1 ${tone.badge}`}>
              {itemTypeLabel(item.item_type, t)}
            </span>
            <span className={item.visibility === "private" ? "font-semibold text-violet-800" : ""}>
              {item.visibility === "family"
                ? t("scheduleVisibilityFamily")
                : t("scheduleVisibilityPrivate")}
            </span>
            <span aria-hidden="true">·</span>
            <span className="max-w-full font-medium [overflow-wrap:anywhere]">
              {t("scheduleAssignee")}: {item.assignee_nickname}
            </span>
            {item.assignee_response !== "accepted" ? (
              <span className={responseBadgeClass(item.assignee_response)}>
                {assigneeResponseLabel(item.assignee_response, t)}
              </span>
            ) : null}
            {item.recurrence_rule && item.recurrence_rule !== "none" ? (
              <>
                <span className="hidden">·</span>
                <span className="rounded-full bg-emerald-50 px-2 py-1 font-medium text-emerald-700 ring-1 ring-emerald-100">
                  {recurrenceLabel(item.recurrence_rule, t)}
                </span>
              </>
            ) : null}
          </div>
          {item.ends_at ? (
            <p className="mt-1 break-words text-xs font-medium text-slate-600">
              {t("scheduleEndTime")} · {toDateKey(new Date(item.starts_at)) === toDateKey(new Date(item.ends_at))
                ? "" : formatDate(item.ends_at, language) + " "}{formatTime(item.ends_at, language)}
            </p>
          ) : null}
          {hasReminder && item.remind_at ? (
            <div className="mt-2 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-100">
              <span>
                {t("scheduleReminderTime")}:{" "}
                {toDateKey(new Date(item.remind_at)) !== toDateKey(new Date(item.starts_at))
                  ? formatDate(item.remind_at, language) + " " : ""}
                {formatTime(item.remind_at, language)}
              </span>
              <span className="h-1 w-1 rounded-full bg-amber-300" />
              <span>
                {item.reminded_at
                  ? t("scheduleReminderSent")
                  : t("scheduleReminderPending")}
              </span>
            </div>
          ) : null}
          {item.note ? (
            <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap text-sm leading-5 text-slate-600 [overflow-wrap:anywhere]">
              {item.note}
            </p>
          ) : null}
        </div>
      </div>

      <div className="relative mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-stone-100 pt-1 empty:hidden">
        {canToggle ? (
          <button
            type="button"
            className="btn-ghost !justify-start !px-1 !text-brand-700"
            disabled={busy}
            onClick={onToggle}
          >
            <span aria-hidden="true" className={`h-4 w-4 rounded-full border-2 border-brand-600 ${done ? "bg-brand-500" : ""}`} />
            {done ? t("scheduleRestore") : t("scheduleDone")}
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className={`btn-ghost min-w-0 px-2 text-sm !text-rose-700 hover:bg-rose-50 ${
              canToggle ? "" : "col-span-2 justify-self-end"
            }`}
            disabled={busy}
            onClick={onDelete}
          >
            {t("scheduleDelete")}
          </button>
        ) : null}
      </div>
    </article>
  );
}

function ScheduleDetailPanel({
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
        className="flex w-full flex-col overflow-hidden rounded-t-3xl bg-canvas shadow-2xl focus:outline-none sm:mx-auto sm:max-w-2xl sm:rounded-3xl"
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
                                  : `max-w-[78%] rounded-[20px] px-3.5 py-2.5 text-sm shadow-[0_10px_24px_rgba(77,67,50,0.08)] ${
                                      isMine
                                        ? "rounded-br-md bg-brand-600 text-white ring-1 ring-white/20"
                                        : event.sender_type === "keeper"
                                          ? "rounded-bl-md bg-white/95 text-slate-800 ring-1 ring-emerald-100/80"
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
                      ><PlusIcon className="h-8 w-8" aria-hidden="true" /></button>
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
                    className="btn-secondary"
                    disabled={itemBusy}
                    onClick={onToggle}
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
      ? "bg-emerald-100 text-emerald-700 ring-emerald-50"
      : tone === "mine"
        ? "bg-brand-600 text-white ring-white/30"
        : "bg-white/90 text-slate-700 ring-white/80";

  return (
    <MemberAvatarCircle
      session={session ?? null}
      avatarRef={avatarRef ?? null}
      name={label}
      ariaHidden
      className={`h-9 w-9 rounded-full text-sm font-bold shadow-[0_8px_18px_rgba(71,64,49,0.08)] ring-1 ${toneClass}`}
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

function scheduleInputIssue(form: ScheduleFormState, members: FamilyMember[]) {
  if (!form.title.trim()) return "error_schedule_title_required";
  const start = new Date(`${form.date}T${form.time}:00`);
  if (!Number.isFinite(start.getTime()) || toDateInput(start) !== form.date || toTimeInput(start) !== form.time)
    return "scheduleStartInvalid";
  if (!!form.endDate !== !!form.endTime) return "scheduleEndIncomplete";
  if (form.endDate) {
    const end = new Date(`${form.endDate}T${form.endTime}:00`);
    if (!(end > start) || toDateInput(end) !== form.endDate || toTimeInput(end) !== form.endTime)
      return "scheduleEndInvalid";
  }
  if (!members.some((member) => member.id === form.assigneeMemberId)) return "scheduleMemberUnavailable";
  return null;
}

function ScheduleFields({
  currentMemberId,
  editing = false,
  disabled,
  form,
  members,
  t,
  onChange,
}: {
  currentMemberId: string;
  editing?: boolean;
  disabled: boolean;
  form: ScheduleFormState;
  members: FamilyMember[];
  t: ReturnType<typeof useLanguage>["t"];
  onChange: (next: ScheduleFormState) => void;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(editing || !!form.note || form.recurrenceRule !== "none");
  const issue = scheduleInputIssue(form, members);
  const start = new Date(`${form.date}T${form.time}:00`);
  const end = new Date(`${form.endDate}T${form.endTime}:00`);
  const duration = (end.getTime() - start.getTime()) / 60000;
  const invalidEnd = issue === "scheduleEndIncomplete" || issue === "scheduleEndInvalid";
  function moveStart(date: string, time: string) {
    const next = { ...form, date, time };
    const nextStart = new Date(`${date}T${time}:00`);
    if (duration > 0 && Number.isFinite(nextStart.getTime())) {
      const nextEnd = new Date(nextStart.getTime() + duration * 60000);
      next.endDate = toDateInput(nextEnd);
      next.endTime = toTimeInput(nextEnd);
    }
    onChange(next);
  }
  return (
    <fieldset data-schedule-fields disabled={disabled} className="flex min-w-0 flex-col gap-3">
      <label>
        <span className="label">{t("scheduleFormTitle")}</span>
        <input
          className="field"
          value={form.title}
          maxLength={60}
          placeholder={t("scheduleTitlePlaceholder")}
          aria-invalid={!form.title.trim()}
          required
          onChange={(event) => onChange({ ...form, title: event.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">{t("scheduleType")}</span>
          <select
            className="field"
            value={form.itemType}
            onChange={(event) =>
              onChange({
                ...form,
                itemType: event.target.value as ScheduleItemType,
              })
            }
          >
            <option value="schedule">{t("scheduleTypeSchedule")}</option>
            <option value="todo">{t("scheduleTypeTodo")}</option>
            <option value="reminder">{t("scheduleTypeReminder")}</option>
          </select>
        </label>
        <label>
          <span className="label">{t("scheduleVisibility")}</span>
          <select
            className="field"
            value={form.visibility}
            onChange={(event) =>
              onChange({
                ...form,
                visibility: event.target.value as ScheduleVisibility,
              })
            }
          >
            <option value="family">{t("scheduleVisibilityFamily")}</option>
            <option value="private">{t("scheduleVisibilityPrivate")}</option>
          </select>
        </label>
      </div>
      {form.visibility === "private" ? (
        <p role="status" className="flex items-center gap-2 text-sm text-violet-800">
          <LockClosedIcon className="h-5 w-5" />{t("schedulePrivateHint")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {[0, 1].map((days) => {
          const date = toDateInput(addDays(new Date(), days));
          return (
            <button key={days} type="button" className="choice-button" aria-pressed={form.date === date}
              onClick={() => moveStart(date, form.time)}>{t(days ? "scheduleTomorrow" : "scheduleToday")}</button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">{t("scheduleDate")}</span>
          <input
            className="field"
            type="date"
            value={form.date}
            aria-invalid={issue === "scheduleStartInvalid"}
            onChange={(event) => moveStart(event.target.value, form.time)}
          />
        </label>
        <label>
          <span className="label">{t("scheduleTime")}</span>
          <input
            className="field"
            type="time"
            value={form.time}
            aria-invalid={issue === "scheduleStartInvalid"}
            onChange={(event) => moveStart(form.date, event.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {[30, 60].map((minutes) => (
          <button key={minutes} type="button" className="choice-button" aria-pressed={duration === minutes}
            disabled={!Number.isFinite(start.getTime())}
            onClick={() => {
              const next = new Date(start.getTime() + minutes * 60000);
              onChange({ ...form, endDate: toDateInput(next), endTime: toTimeInput(next) });
            }}>{t("scheduleDuration", { minutes })}</button>
        ))}
        {(form.endDate || form.endTime) && (
          <button type="button" className="choice-button"
            onClick={() => onChange({ ...form, endDate: "", endTime: "" })}>{t("scheduleNoEndTime")}</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">{t("scheduleEndDate")}</span>
          <input
            className="field"
            type="date"
            value={form.endDate}
            min={form.date}
            aria-invalid={invalidEnd}
            onChange={(event) =>
              onChange({ ...form, endDate: event.target.value })
            }
          />
        </label>
        <label>
          <span className="label">{t("scheduleEndTime")}</span>
          <input
            className="field"
            type="time"
            value={form.endTime}
            aria-invalid={invalidEnd}
            onChange={(event) =>
              onChange({ ...form, endTime: event.target.value })
            }
          />
        </label>
      </div>
      <div className="flex min-w-0 items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="label">{t("scheduleAssignee")}</span>
          <select
          className="field"
          value={form.assigneeMemberId}
          aria-invalid={issue === "scheduleMemberUnavailable"}
          onChange={(event) =>
            onChange({ ...form, assigneeMemberId: event.target.value })
          }
        >
          {!members.some((member) => member.id === form.assigneeMemberId) && (
            <option disabled value={form.assigneeMemberId}>{t("scheduleMemberUnavailable")}</option>
          )}
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.nickname}
            </option>
          ))}
        </select>
        </label>
        {members.some((member) => member.id === currentMemberId) && (
          <button type="button" className="choice-button mb-px shrink-0" aria-pressed={form.assigneeMemberId === currentMemberId}
            onClick={() => onChange({ ...form, assigneeMemberId: currentMemberId })}>
            {t("scheduleAssignMe")}
          </button>
        )}
      </div>
      <button type="button" className="flex min-h-11 items-center gap-2 border-t border-stone-100 pt-2 text-left text-sm font-semibold text-brand-800"
        aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(!advancedOpen)}>
        <span className="min-w-0 flex-1">
          <span className="block">{t("scheduleOptions")}</span>
          {!advancedOpen && (
            <span className="mt-1 block font-normal leading-5 text-slate-600">
              {[
                form.reminderOffsets.length ? form.reminderOffsets.map((o) => reminderOffsetLabel(o, t)).join(" · ") : t("scheduleReminderNone"),
                form.recurrenceRule !== "none" && recurrenceLabel(form.recurrenceRule, t),
                form.note.trim() && t("scheduleHasNote"),
              ].filter(Boolean).join(" · ")}
            </span>
          )}
        </span>
        <ChevronDownIcon className={advancedOpen ? "h-5 w-5 rotate-180" : "h-5 w-5"} aria-hidden />
      </button>
      {advancedOpen && <>
      <ReminderOffsetChips
        value={form.reminderOffsets}
        t={t}
        onChange={(reminderOffsets) => onChange({ ...form, reminderOffsets })}
      />
      <label>
        <span className="label">{t("scheduleRepeat")}</span>
        <select
          className="field"
          value={form.recurrenceRule}
          onChange={(event) =>
            onChange({
              ...form,
              recurrenceRule: event.target.value as ScheduleRecurrenceRule,
            })
          }
        >
          <option value="none">{t("scheduleRepeatNone")}</option>
          <option value="daily">{t("scheduleRepeatDaily")}</option>
          <option value="weekly">{t("scheduleRepeatWeekly")}</option>
          <option value="monthly">{t("scheduleRepeatMonthly")}</option>
        </select>
        {editing && <span className="field-hint block">{t("scheduleRepeatEditHelp")}</span>}
      </label>
      <label>
        <span className="label">{t("scheduleNote")}</span>
        <textarea
          className="field !min-h-24 resize-y"
          value={form.note}
          maxLength={500}
          onChange={(event) => onChange({ ...form, note: event.target.value })}
        />
      </label>
      </>}
      {issue && (form.title || editing) ? <p className="field-error-text" role="status">{t(issue)}</p> : null}
    </fieldset>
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

function ReminderOffsetChips({
  value,
  t,
  onChange,
}: {
  value: ScheduleReminderOffset[];
  t: ReturnType<typeof useLanguage>["t"];
  onChange: (offsets: ScheduleReminderOffset[]) => void;
}) {
  function toggle(offset: ScheduleReminderOffset) {
    const next = value.includes(offset)
      ? value.filter((current) => current !== offset)
      : [...value, offset];
    onChange(next.sort((a, b) => a - b));
  }

  return (
    <div>
      <div className="flex min-h-11 items-center justify-between gap-1">
        <span className="label !mb-0">{t("scheduleReminder")}</span>
        {value.length > 0 && <button type="button" className="btn-ghost !px-2" onClick={() => onChange([])}>
          {t("scheduleClearReminders")}
        </button>}
      </div>
      <div className="flex flex-wrap gap-2">
        {REMINDER_OFFSETS.map((offset) => {
          const active = value.includes(offset);
          return (
            <button
              key={offset}
              type="button"
              aria-pressed={active}
              className="choice-button"
              onClick={() => toggle(offset)}
            >
              {reminderOffsetLabel(offset, t)}
            </button>
          );
        })}
      </div>
      {value.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">
          {t("scheduleReminderNone")}
        </p>
      ) : null}
    </div>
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

function ScheduleRangeControl({
  viewMode,
  selectedDate,
  t,
  language,
  onViewModeChange,
  onSelectDate,
  onPrevious,
  onNext,
  onToday,
}: {
  viewMode: ScheduleViewMode;
  selectedDate: Date;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onViewModeChange: (mode: ScheduleViewMode) => void;
  onSelectDate: (date: Date) => void;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
}) {
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDate, setJumpDate] = useState("");
  const jumpRef = useRef<HTMLButtonElement>(null);
  const includesToday = rangeContainsToday(viewMode, selectedDate);
  const holiday = viewMode !== "month" ? getJapanHoliday(selectedDate) : null;

  return (
    <section className="mb-2">
      <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white p-1">
        {VIEW_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            className={`min-h-11 rounded-xl text-sm font-semibold transition ${
              viewMode === mode
                ? "bg-brand-500 text-brand-950"
                : "text-slate-600 hover:bg-brand-50"
            }`}
            aria-pressed={viewMode === mode}
            onClick={() => onViewModeChange(mode)}
          >
            {viewModeLabel(mode, t)}
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex items-center gap-1">
        <button
          type="button"
          className="tool-icon-button !bg-white"
          aria-label={t("schedulePrevious")}
          onClick={onPrevious}
        >
          <ChevronLeftIcon className="tool-icon" aria-hidden="true" />
        </button>
        <button
          type="button"
          ref={jumpRef}
          className="native-press flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-center gap-x-1 rounded-xl px-1 text-center text-sm font-bold tabular-nums text-ink"
          aria-expanded={jumpOpen}
          aria-label={t("scheduleJump") + " · " + rangeTitle(viewMode, selectedDate, language)}
          onClick={() => {
            setJumpDate(toDateInput(selectedDate));
            setJumpOpen(!jumpOpen);
          }}
        >
          <span>{rangeTitle(viewMode, selectedDate, language)}</span>
          <ChevronDownIcon className="h-4 w-4" aria-hidden />
          {holiday ? <HolidayChip holiday={holiday} compact /> : null}
        </button>
        <button type="button" className={`min-h-11 min-w-11 rounded-xl px-2 text-sm font-semibold text-brand-800 ${includesToday ? "bg-brand-100" : "bg-white"}`}
          onClick={() => { setJumpOpen(false); onToday(); }}>
          {t("scheduleTodayButton")}
        </button>
        <button
          type="button"
          className="tool-icon-button !bg-white"
          aria-label={t("scheduleNext")}
          onClick={onNext}
        >
          <ChevronRightIcon className="tool-icon" aria-hidden="true" />
        </button>
      </div>
      {jumpOpen ? (
        <form className="mt-1 flex min-w-0 items-center gap-1 rounded-2xl bg-white p-2"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setJumpOpen(false);
              jumpRef.current?.focus();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (!jumpDate) return;
            onSelectDate(parseDateParam(jumpDate));
            setJumpOpen(false);
            jumpRef.current?.focus();
          }}>
          <input autoFocus className="field flex-1" type="date" required aria-label={t("scheduleJump")}
            value={jumpDate} onChange={(e) => setJumpDate(e.target.value)} />
          <button type="submit" className="btn-primary shrink-0">{t("scheduleJump")}</button>
        </form>
      ) : null}
    </section>
  );
}

function ScheduleFilters({
  searchText,
  assigneeFilter,
  assigneeUnavailable,
  typeFilter,
  visibilityFilter,
  members,
  hasActiveFilters,
  currentMemberId,
  matchCount,
  openOnly,
  onToggleOpenOnly,
  open,
  t,
  onSearchTextChange,
  onAssigneeFilterChange,
  onTypeFilterChange,
  onVisibilityFilterChange,
  onToggleOpen,
  onClear,
}: {
  searchText: string;
  assigneeFilter: ScheduleAssigneeFilter;
  assigneeUnavailable: boolean;
  typeFilter: ScheduleTypeFilter;
  visibilityFilter: ScheduleVisibilityFilter;
  members: FamilyMember[];
  hasActiveFilters: boolean;
  currentMemberId: string;
  matchCount: number | null;
  openOnly: boolean;
  onToggleOpenOnly: () => void;
  open: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  onSearchTextChange: (value: string) => void;
  onAssigneeFilterChange: (value: ScheduleAssigneeFilter) => void;
  onTypeFilterChange: (value: ScheduleTypeFilter) => void;
  onVisibilityFilterChange: (value: ScheduleVisibilityFilter) => void;
  onToggleOpen: () => void;
  onClear: () => void;
}) {
  const filterFields = (
    <div
      className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3"
    >
      <label>
        <span className="sr-only">{t("scheduleAssignee")}</span>
        <select
          className="field h-10 rounded-xl"
          value={assigneeFilter}
          onChange={(event) =>
            onAssigneeFilterChange(
              event.target.value as ScheduleAssigneeFilter,
            )
          }
        >
          <option value="all">{t("scheduleAllAssignees")}</option>
          {assigneeUnavailable ? (
            <option value={assigneeFilter} disabled>{t("scheduleUnavailableAssignee")}</option>
          ) : null}
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.nickname}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="sr-only">{t("scheduleType")}</span>
        <select
          className="field h-10 rounded-xl"
          value={typeFilter}
          onChange={(event) =>
            onTypeFilterChange(event.target.value as ScheduleTypeFilter)
          }
        >
          {TYPE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {typeFilterLabel(value, t)}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="sr-only">{t("scheduleVisibility")}</span>
        <select
          className="field h-10 rounded-xl"
          value={visibilityFilter}
          onChange={(event) =>
            onVisibilityFilterChange(
              event.target.value as ScheduleVisibilityFilter,
            )
          }
        >
          {VISIBILITY_FILTERS.map((value) => (
            <option key={value} value={value}>
              {visibilityFilterLabel(value, t)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  const activeFilterNotice = hasActiveFilters ? (
    <div
      className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3"
    >
      <span className="truncate text-xs font-medium text-slate-500">
        <span role="status">{matchCount === null ? t("commonLoading") : t("scheduleItemCount", { count: matchCount })}</span>
      </span>
      <button
        type="button"
        className="min-h-11 shrink-0 text-sm font-semibold text-brand-600"
        onClick={onClear}
      >
        {t("scheduleClearFilters")}
      </button>
    </div>
  ) : null;

  return (
    <section className="mb-3 rounded-[18px] bg-white p-3" aria-label={t("scheduleSearch")}>
      <div className="flex items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">{t("scheduleSearch")}</span>
          <input
            className="field rounded-xl"
            value={searchText}
            maxLength={40}
            type="search" autoComplete="off" enterKeyHint="search"
            placeholder={t("scheduleSearchPlaceholder")}
            onChange={(event) => onSearchTextChange(event.target.value)}
          />
        </label>
        <button
          type="button"
          className={`min-h-11 shrink-0 rounded-xl px-3 text-sm font-semibold transition ${
            open || hasActiveFilters
              ? "bg-brand-50 text-brand-700 ring-1 ring-brand-100"
              : "bg-slate-50 text-slate-700 ring-1 ring-slate-200"
          }`}
          onClick={onToggleOpen}
          aria-expanded={open}
        >
          {hasActiveFilters ? t("scheduleFiltersActive") : t("scheduleFilters")}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="choice-button" aria-pressed={assigneeFilter === currentMemberId}
          onClick={() => onAssigneeFilterChange(assigneeFilter === currentMemberId ? "all" : currentMemberId)}>
          {t("scheduleMineOnly")}
        </button>
        <button type="button" className="choice-button" aria-pressed={openOnly} onClick={onToggleOpenOnly}>
          {t("scheduleActiveOnly")}
        </button>
      </div>
      {open ? filterFields : null}
      {activeFilterNotice}
    </section>
  );
}

function HolidayChip({
  holiday,
  compact = false,
}: {
  holiday: JapanHoliday;
  compact?: boolean;
}) {
  return (
    <span
      className={`inline-flex max-w-full shrink-0 items-center rounded-full bg-rose-50 font-semibold text-rose-700 ring-1 ring-rose-100 ${
        compact ? "px-2 py-0.5 text-[11px]" : "mt-1 px-2 py-0.5 text-[11px]"
      }`}
      title={holiday.name}
    >
      <span className="mr-1 rounded-full bg-rose-100 px-1 text-[10px] leading-4">
        休
      </span>
      <span className="max-w-[7rem] truncate">{holiday.name}</span>
    </span>
  );
}

function MyTodaySection({
  items,
  t,
  language,
  onOpen,
}: {
  items: ScheduleItem[];
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: (itemId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const preview = expanded ? items : items.slice(0, 2);

  return (
    <section className="mb-2 overflow-hidden rounded-2xl bg-white px-3">
      <div className="flex items-center gap-2">
        <CalendarDaysIcon className="h-6 w-6" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 py-1 text-sm font-semibold text-ink">
          {items.length ? t("scheduleMyToday") : t("scheduleMyTodayEmpty")}
        </h2>
        {items.length > 2 && (
          <button type="button" className="btn-ghost !px-2 !text-brand-800" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? t("commonShowLess") : t("scheduleMoreItems", { count: items.length - 2 })}
          </button>
        )}
      </div>
      {preview.map((item) => (
        <button
          key={item.id}
          type="button"
          className="flex min-h-11 w-full items-center gap-2 border-t border-stone-100 text-left text-sm font-medium text-ink hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
          onClick={() => onOpen(item.id)}
        >
          <span className="shrink-0 font-bold tabular-nums text-brand-700">
            {formatTime(item.starts_at, language)}
          </span>
          <span className="min-w-0 flex-1 truncate">{item.title}</span>
          {item.visibility === "private" ? <LockBadge /> : null}
          <ChevronRightIcon className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

function ScheduleEmptyState({
  hasActiveFilters,
  t,
  onQuickAdd,
}: {
  hasActiveFilters: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  onQuickAdd: () => void;
}) {
  return (
    <div className="section-card text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-50 text-2xl">
        {hasActiveFilters ? <MagnifyingGlassIcon className="h-6 w-6" aria-hidden /> : <CalendarDaysIcon className="h-8 w-8" aria-hidden />}
      </div>
      <h2 className="mt-3 text-base font-semibold text-slate-900">
        {hasActiveFilters
          ? t("scheduleSearchEmptyTitle")
          : t("scheduleNoPlanTitle")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-slate-500">
        {hasActiveFilters
          ? t("scheduleSearchEmptyDescription")
          : t("scheduleNoPlanDescription")}
      </p>
      {!hasActiveFilters ? (
        <button
          type="button"
          className="btn-primary mt-4"
          onClick={onQuickAdd}
        >
          {t("scheduleNewForDay")}
        </button>
      ) : null}
    </div>
  );
}

function DayView({
  items,
  session,
  busy,
  hasActiveFilters,
  t,
  language,
  onOpen,
  onQuickAdd,
  onToggle,
  onDelete,
}: {
  items: ScheduleItem[];
  session: LocalSession;
  busy: string | null;
  hasActiveFilters: boolean;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: (itemId: string) => void;
  onQuickAdd: () => void;
  onToggle: (item: ScheduleItem) => void;
  onDelete: (item: ScheduleItem) => void;
}) {
  if (items.length === 0) {
    return (
      <ScheduleEmptyState
        hasActiveFilters={hasActiveFilters}
        t={t}
        onQuickAdd={onQuickAdd}
      />
    );
  }

  const open = items.filter((item) => item.status !== "done");
  const done = items.filter((item) => item.status === "done");
  const renderCard = (item: ScheduleItem) => (
    <ScheduleCard key={item.id} item={item} session={session} busy={busy === item.id} t={t}
      language={language} onOpen={() => onOpen(item.id)}
      onToggle={() => onToggle(item)} onDelete={() => onDelete(item)} />
  );
  return (
    <div className="flex flex-col gap-3">
      {open.map(renderCard)}
      {done.length > 0 && (
        <details open className="group">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-700">
            {t("scheduleStatusDone")} · {done.length}
          </summary>
          <div className="flex flex-col gap-3">{done.map(renderCard)}</div>
        </details>
      )}
    </div>
  );
}

function WeekView({
  onSelectDay,
  onQuickAdd,
  groupedItems,
  visibleDays,
  session,
  busy,
  t,
  language,
  onOpen,
  onToggle,
  onDelete,
}: {
  onSelectDay: (day: Date) => void;
  onQuickAdd: (day: Date) => void;
  groupedItems: Map<string, ScheduleItem[]>;
  visibleDays: Date[];
  session: LocalSession;
  busy: string | null;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onOpen: (itemId: string) => void;
  onToggle: (item: ScheduleItem) => void;
  onDelete: (item: ScheduleItem) => void;
}) {
  return (
    <>
      {visibleDays.map((day) => {
        const dayItems = groupedItems.get(toDateKey(day)) ?? [];
        const holiday = getJapanHoliday(day);
        return (
          <section key={toDateKey(day)} className={dayItems.length
            ? "flex flex-col gap-2"
            : "flex flex-wrap items-center justify-between gap-2 border-t border-stone-200"}>
            <div className="flex flex-1 items-center gap-2">
              <h2 className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm font-semibold">
                <button type="button" onClick={() => onSelectDay(day)}
                  aria-label={t("schedulePickDay", { date: formatWeekDayTitle(day, language) })}
                  aria-current={toDateKey(day) === toDateKey(new Date()) ? "date" : undefined}
                  className="min-h-11 rounded-xl px-1 text-slate-700 aria-[current=date]:bg-brand-100 aria-[current=date]:text-brand-950">
                  {formatWeekDayTitle(day, language)}
                </button>
                {holiday ? <HolidayChip holiday={holiday} compact /> : null}
              </h2>
              {!dayItems.length && <span className="max-w-[48%] text-sm text-slate-600">{t("scheduleDayEmpty")}</span>}
              <button type="button" className="btn-ghost btn-icon shrink-0"
                onClick={() => onQuickAdd(day)}
                aria-label={t("scheduleAddOn", { date: formatWeekDayTitle(day, language) })}>
                <PlusIcon className="h-6 w-6" aria-hidden />
              </button>
            </div>
            {dayItems.length === 0 ? null : (
              dayItems.map((item) => (
                <ScheduleCard
                  key={item.id}
                  item={item}
                  session={session}
                  busy={busy === item.id}
                  t={t}
                  language={language}
                  onOpen={() => onOpen(item.id)}
                  onToggle={() => onToggle(item)}
                  onDelete={() => onDelete(item)}
                />
              ))
            )}
          </section>
        );
      })}
    </>
  );
}

type ScheduleTone = "schedule" | "todo" | "reminder" | "private" | "done";

interface ScheduleToneClasses {
  accent: string;
  badge: string;
  cardRing: string;
  monthChip: string;
  time: string;
}

function scheduleItemTone(item: ScheduleItem): ScheduleTone {
  if (item.status === "done") return "done";
  if (item.visibility === "private") return "private";
  return item.item_type;
}

function scheduleToneClasses(item: ScheduleItem): ScheduleToneClasses {
  switch (scheduleItemTone(item)) {
    case "todo":
      return {
        accent: "bg-violet-500",
        badge: "bg-violet-50 text-violet-700 ring-violet-100",
        cardRing: "ring-slate-100 hover:ring-violet-100",
        monthChip: "bg-violet-100 text-violet-900 ring-violet-200",
        time: "text-violet-700",
      };
    case "reminder":
      return {
        accent: "bg-amber-400",
        badge: "bg-amber-50 text-amber-700 ring-amber-100",
        cardRing: "ring-slate-100 hover:ring-amber-100",
        monthChip: "bg-amber-300 text-amber-950 ring-amber-200",
        time: "text-amber-700",
      };
    case "private":
      return {
        accent: "bg-fuchsia-500",
        badge: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-100",
        cardRing: "ring-slate-100 hover:ring-fuchsia-100",
        monthChip: "bg-fuchsia-100 text-fuchsia-900 ring-fuchsia-200",
        time: "text-fuchsia-700",
      };
    case "done":
      return {
        accent: "bg-slate-300",
        badge: "bg-slate-100 text-slate-500 ring-slate-200",
        cardRing: "ring-slate-100",
        monthChip: "bg-slate-200 text-slate-500 ring-slate-200 line-through",
        time: "text-slate-500",
      };
    default:
      return {
        accent: "bg-brand-500",
        badge: "bg-brand-50 text-brand-700 ring-brand-100",
        cardRing: "ring-slate-100 hover:ring-brand-100",
        monthChip: "bg-brand-100 text-brand-950 ring-brand-200",
        time: "text-brand-700",
      };
  }
}

function dayNumberClass({
  day,
  isHoliday,
  isToday,
  isSelected,
  isCurrentMonth,
}: {
  day: Date;
  isHoliday: boolean;
  isToday: boolean;
  isSelected: boolean;
  isCurrentMonth: boolean;
}): string {
  const base =
    "inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm font-semibold tabular-nums";
  if (isSelected) return `${base} bg-brand-500 text-brand-950`;
  if (isToday) return `${base} bg-amber-100 text-amber-700 ring-1 ring-amber-200`;
  if (!isCurrentMonth) return `${base} font-normal text-slate-500`;
  if (isHoliday) return `${base} bg-rose-50 text-rose-600 ring-1 ring-rose-100`;
  if (day.getDay() === 0) return `${base} text-rose-700`;
  if (day.getDay() === 6) return `${base} text-blue-700`;
  return `${base} text-slate-700`;
}

function MonthView({
  groupedItems,
  visibleDays,
  selectedDate,
  t,
  language,
  onSelectDay,
  onOpen,
}: {
  groupedItems: Map<string, ScheduleItem[]>;
  visibleDays: Date[];
  selectedDate: Date;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onSelectDay: (date: Date) => void;
  onOpen: (itemId: string) => void;
}) {
  const todayKey = toDateKey(new Date());
  const selectedKey = toDateKey(selectedDate);
  const selectedMonth = selectedDate.getMonth();
  const weekDayLabels = weekDaysForLocale(language);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="grid grid-cols-7 bg-slate-50/80">
        {weekDayLabels.map((label, index) => (
          <div
            key={label}
            className={`border-b border-slate-200 px-1 py-1.5 text-center text-[11px] font-semibold ${
              index === 0
                ? "text-rose-700"
                : index === 6
                  ? "text-blue-700"
                  : "text-slate-600"
            } ${index === 6 ? "" : "border-r border-slate-200"}`}
          >
            {label}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {visibleDays.map((day, index) => {
          const key = toDateKey(day);
          const dayItems = groupedItems.get(key) ?? [];
          const isToday = key === todayKey;
          const isSelected = key === selectedKey;
          const holiday = getJapanHoliday(day);
          const isCurrentMonth = day.getMonth() === selectedMonth;
          const isLastColumn = index % 7 === 6;
          const isLastRow = index >= visibleDays.length - 7;
          const visibleItems = dayItems.slice(0, 3);
          const extraCount = Math.max(0, dayItems.length - visibleItems.length);

          return (
            <div
              key={key}
              className={`relative min-w-0 p-1 transition ${
                isLastColumn ? "" : "border-r border-slate-100"
              } ${isLastRow ? "" : "border-b border-slate-100"} ${
                isSelected
                  ? "bg-brand-50/80 ring-1 ring-inset ring-brand-200"
                  : isToday
                    ? "bg-amber-50/70"
                    : holiday && isCurrentMonth
                      ? "bg-rose-50/60 hover:bg-rose-50"
                    : isCurrentMonth
                      ? "bg-white hover:bg-slate-50"
                      : "bg-slate-50/70 text-slate-300"
              }`}
            >
              <button
                type="button"
                aria-label={isCurrentMonth ? `${formatDate(day.toISOString(), language)} ${t("scheduleItemCount", {
                  count: dayItems.length,
                })}` : t("schedulePickDay", { date: formatDate(day.toISOString(), language) })}
                aria-current={isToday ? "date" : undefined}
                aria-pressed={isSelected}
                className="absolute inset-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
                onClick={() => onSelectDay(day)}
              />
              <div className="flex min-h-14 min-w-0 flex-col sm:min-h-20">
                <div className="flex flex-col items-center gap-0.5">
                  <span
                    className={dayNumberClass({
                      day,
                      isToday,
                      isHoliday: Boolean(holiday),
                      isSelected,
                      isCurrentMonth,
                    })}
                  >
                    {day.getDate()}
                  </span>
                  {holiday && isCurrentMonth ? (
                    <span
                      className="max-w-full truncate rounded-md bg-rose-100 px-0.5 text-[10px] font-semibold leading-4 text-rose-800"
                      title={holiday.name}
                    >
                      {holiday.shortName}
                    </span>
                  ) : isToday ? (
                    <span className="max-w-full truncate text-[10px] font-semibold leading-4 text-brand-700">
                      {t("scheduleTodayButton")}
                    </span>
                  ) : null}
                </div>
                <div className="mt-1 flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
                  {visibleItems.map((item) => (
                    <ScheduleMonthChip
                      key={item.id}
                      item={item}
                      label={`${formatTime(item.starts_at, language)} ${item.title} · ${t(item.visibility === "private" ? "scheduleVisibilityPrivate" : "scheduleVisibilityFamily")}`}
                      onOpen={() => onOpen(item.id)}
                    />
                  ))}
                  {extraCount > 0 ? (
                    <button type="button" className="relative min-h-7 rounded-md bg-brand-50 text-xs font-bold tabular-nums text-brand-800"
                      aria-label={t("scheduleMoreItems", { count: extraCount })}
                      onClick={() => onSelectDay(day)}>+{extraCount}</button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ScheduleMonthChip({
  item,
  label,
  onOpen,
}: {
  item: ScheduleItem;
  label: string;
  onOpen: () => void;
}) {
  const tone = scheduleToneClasses(item);
  return (
    <button
      type="button"
      title={item.title}
      aria-label={label}
      className={`relative flex min-h-6 min-w-0 items-center gap-0.5 rounded-[4px] px-px text-left text-[11px] font-semibold leading-none ring-1 transition hover:brightness-95 sm:text-xs ${tone.monthChip}`}
      onClick={onOpen}
    >
      {item.visibility === "private" ? <MiniLockBadge /> : null}
      <span className="min-w-0 flex-1 truncate">{item.title}</span>
    </button>
  );
}

function MiniLockBadge() {
  return (
    <span className="inline-flex h-3 w-3 shrink-0 items-center justify-center rounded-full bg-white/80 text-violet-700">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-2 w-2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    </span>
  );
}

function LockBadge() {
  return (
    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-violet-50 text-violet-600 ring-1 ring-violet-100">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-3.5 w-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    </span>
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

function defaultFormState(session: LocalSession | null): ScheduleFormState {
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  return {
    title: "",
    note: "",
    itemType: "schedule",
    visibility: "family",
    date: toDateInput(now),
    time: toTimeInput(now),
    endDate: "",
    endTime: "",
    assigneeMemberId: session?.member_id ?? "",
    reminderOffsets: [0],
    recurrenceRule: "none",
  };
}

function defaultFormStateForDate(
  session: LocalSession,
  date: Date,
): ScheduleFormState {
  const target = startOfDay(date);
  const today = startOfDay(new Date());
  const start = new Date(target);
  if (target.getTime() === today.getTime()) {
    const now = new Date();
    now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
    // Rounding 23:59 to midnight must advance the date as well.
    start.setTime(now.getTime());
  } else {
    start.setHours(9, 0, 0, 0);
  }

  return {
    ...defaultFormState(session),
    date: toDateInput(start),
    time: toTimeInput(start),
    assigneeMemberId: session.member_id,
  };
}

function formStateFromItem(
  item: ScheduleItem,
  reminderStatus?: ScheduleReminderStatus | null,
): ScheduleFormState {
  const startsAt = new Date(item.starts_at);
  const endsAt = item.ends_at ? new Date(item.ends_at) : null;
  return {
    title: item.title,
    note: item.note ?? "",
    itemType: item.item_type,
    visibility: item.visibility,
    date: toDateInput(startsAt),
    time: toTimeInput(startsAt),
    endDate: endsAt ? toDateInput(endsAt) : "",
    endTime: endsAt ? toTimeInput(endsAt) : "",
    assigneeMemberId: item.assignee_member_id,
    reminderOffsets:
      reminderStatus?.rules && reminderStatus.rules.length > 0
        ? reminderStatus.rules
        : reminderOffsetsFromItem(item),
    recurrenceRule: item.recurrence_rule ?? "none",
  };
}

function reminderOffsetsFromItem(item: ScheduleItem): ScheduleReminderOffset[] {
  if (!item.remind_at) return [];
  const starts = new Date(item.starts_at).getTime();
  const remind = new Date(item.remind_at).getTime();
  const diffMinutes = Math.round((starts - remind) / 60_000);
  if (diffMinutes === 0) return [0];
  if (diffMinutes === 10) return [10];
  if (diffMinutes === 30) return [30];
  if (diffMinutes === 60) return [60];
  if (diffMinutes === 1440) return [1440];
  return [0];
}

function typeFilterLabel(
  value: ScheduleTypeFilter,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "all") return t("scheduleAllTypes");
  return itemTypeLabel(value, t);
}

function visibilityFilterLabel(
  value: ScheduleVisibilityFilter,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "all") return t("scheduleAllVisibility");
  if (value === "private") return t("scheduleVisibilityPrivate");
  return t("scheduleVisibilityFamily");
}

function assigneeResponseLabel(
  value: string,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (value === "accepted") return t("scheduleResponseAccepted");
  if (value === "declined") return t("scheduleResponseDeclined");
  return t("scheduleResponsePending");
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

function responseBadgeClass(value: string): string {
  if (value === "accepted") {
    return "rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-100";
  }
  if (value === "declined") {
    return "rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-100";
  }
  return "rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-100";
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

function reminderOffsetLabel(
  offset: ScheduleReminderOffset,
  t: ReturnType<typeof useLanguage>["t"],
): string {
  if (offset === 0) return t("scheduleReminderAtTime");
  if (offset === 10) return t("scheduleReminderBefore10");
  if (offset === 30) return t("scheduleReminderBefore30");
  if (offset === 60) return t("scheduleReminderBefore60");
  return t("scheduleReminderBefore1440");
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
    return "rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-100";
  }
  if (value === "failed" || value === "gone") {
    return "rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-100";
  }
  if (value === "skipped") {
    return "rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-200";
  }
  return "rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-100";
}

function itemTypeLabel(
  type: ScheduleItemType,
  t: ReturnType<typeof useLanguage>["t"],
) {
  switch (type) {
    case "todo":
      return t("scheduleTypeTodo");
    case "reminder":
      return t("scheduleTypeReminder");
    default:
      return t("scheduleTypeSchedule");
  }
}

function parseViewMode(value: string | null): ScheduleViewMode {
  if (value === "day" || value === "week" || value === "month") return value;
  return "month";
}

function parseTypeFilter(value: string | null): ScheduleTypeFilter {
  return value === "schedule" || value === "todo" || value === "reminder"
    ? value
    : "all";
}

function parseVisibilityFilter(value: string | null): ScheduleVisibilityFilter {
  return value === "family" || value === "private" ? value : "all";
}

function parseAssigneeFilter(values: string[]): ScheduleAssigneeFilter {
  if (!values.length) return "all";
  const [value] = values;
  if (values.length === 1 && (value === "all" || isUuid(value))) return value;
  return "unavailable";
}

function parseDateParam(value: string | null): Date {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return startOfDay(new Date());
  }
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return startOfDay(new Date());
  return startOfDay(parsed);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function viewModeLabel(
  mode: ScheduleViewMode,
  t: ReturnType<typeof useLanguage>["t"],
) {
  switch (mode) {
    case "week":
      return t("scheduleViewWeek");
    case "month":
      return t("scheduleViewMonth");
    default:
      return t("scheduleViewDay");
  }
}

function recurrenceLabel(
  rule: ScheduleRecurrenceRule,
  t: ReturnType<typeof useLanguage>["t"],
) {
  switch (rule) {
    case "daily":
      return t("scheduleRepeatDaily");
    case "weekly":
      return t("scheduleRepeatWeekly");
    case "monthly":
      return t("scheduleRepeatMonthly");
    default:
      return t("scheduleRepeatNone");
  }
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function startOfWeek(date: Date): Date {
  const copy = startOfDay(date);
  const day = copy.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  return addDays(copy, mondayOffset);
}

function startOfCalendarWeek(date: Date): Date {
  const copy = startOfDay(date);
  return addDays(copy, -copy.getDay());
}

function startOfMonth(date: Date): Date {
  const copy = startOfDay(date);
  copy.setDate(1);
  return copy;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function addMonths(date: Date, months: number): Date {
  const copy = new Date(date);
  const day = copy.getDate();
  copy.setDate(1);
  copy.setMonth(copy.getMonth() + months);
  const last = new Date(copy.getFullYear(), copy.getMonth() + 1, 0).getDate();
  copy.setDate(Math.min(day, last));
  return copy;
}

function getRange(
  mode: ScheduleViewMode,
  selectedDate: Date,
): { start: Date; end: Date } {
  if (mode === "week") {
    const start = startOfWeek(selectedDate);
    return { start, end: addDays(start, 7) };
  }
  if (mode === "month") {
    const start = startOfMonth(selectedDate);
    return { start, end: addMonths(start, 1) };
  }
  const start = startOfDay(selectedDate);
  return { start, end: addDays(start, 1) };
}

function rangeContainsToday(
  mode: ScheduleViewMode,
  selectedDate: Date,
): boolean {
  const today = startOfDay(new Date()).getTime();
  const range = getRange(mode, selectedDate);
  return today >= range.start.getTime() && today < range.end.getTime();
}

function daysForView(mode: ScheduleViewMode, selectedDate: Date): Date[] {
  const range = getRange(mode, selectedDate);
  const days: Date[] = [];
  for (let day = range.start; day < range.end; day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

function calendarDaysForMonth(selectedDate: Date): Date[] {
  const monthStart = startOfMonth(selectedDate);
  const monthEnd = addMonths(monthStart, 1);
  const gridStart = startOfCalendarWeek(monthStart);
  const endWeekStart = startOfCalendarWeek(addDays(monthEnd, -1));
  const gridEnd = addDays(endWeekStart, 7);
  const days: Date[] = [];
  for (let day = gridStart; day < gridEnd; day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

function shiftDateForView(
  date: Date,
  mode: ScheduleViewMode,
  amount: number,
): Date {
  if (mode === "week") return addDays(date, amount * 7);
  if (mode === "month") return addMonths(date, amount);
  return addDays(date, amount);
}

function groupItemsByDay(items: ScheduleItem[]): Map<string, ScheduleItem[]> {
  const grouped = new Map<string, ScheduleItem[]>();
  for (const item of items) {
    const key = toDateKey(new Date(item.starts_at));
    const rows = grouped.get(key) ?? [];
    rows.push(item);
    grouped.set(key, rows);
  }
  return grouped;
}

function toDateKey(date: Date): string {
  return toDateInput(date);
}

function rangeTitle(
  mode: ScheduleViewMode,
  selectedDate: Date,
  language: string,
): string {
  if (mode === "week") {
    const start = startOfWeek(selectedDate);
    const end = addDays(start, 6);
    return `${formatDate(start.toISOString(), language)} - ${formatDate(
      end.toISOString(),
      language,
    )}`;
  }
  return calendarLabel(selectedDate, language, mode === "month" ? "month" : "fullDate");
}

function toDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toTimeInput(date: Date): string {
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${hour}:${minute}`;
}

function localDateTimeToIso(date: string, time: string): string {
  if (!date || !time) throw new Error("invalid_schedule_time");
  const parsed = new Date(`${date}T${time}:00`);
  if (Number.isNaN(parsed.getTime())) throw new Error("invalid_schedule_time");
  return parsed.toISOString();
}

function reminderToIso(
  offsets: ScheduleReminderOffset[],
  startsAtIso: string,
): string | null {
  if (offsets.length === 0) return null;
  const date = new Date(startsAtIso);
  if (Number.isNaN(date.getTime())) throw new Error("invalid_schedule_time");
  const maxOffset = Math.max(...offsets);
  date.setMinutes(date.getMinutes() - maxOffset);
  return date.toISOString();
}

function formatTime(value: string, language: string): string {
  return calendarLabel(value, language, "time");
}

function formatDate(value: string, language: string): string {
  return calendarLabel(value, language, "day");
}

function formatWeekDayTitle(date: Date, language: string): string {
  return calendarLabel(date, language, "dayTitle");
}

function weekDaysForLocale(language: string): string[] {
  const sunday = new Date("2026-05-17T00:00:00");
  return Array.from({ length: 7 }, (_, index) => calendarLabel(addDays(sunday, index), language, "weekday"));
}
