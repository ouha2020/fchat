"use client";
import FamilyHeader, { usePageSearch } from "@/components/ui/FamilyHeader";
import FamilyDock from "@/components/ui/FamilyDock";

import dynamic from "next/dynamic";
import { memberLoadMessage, type MemberLoadError, useRefreshError } from "@/lib/memberLoadError";
import { foregroundInterval, inForeground } from "@/lib/foreground";
import { calendarLabel, monthWeekdays } from "@/lib/format";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { pageOrigin } from "@/lib/pageOrigin";
import { useRouter, useSearchParams } from "next/navigation";
import { memo, Suspense, useCallback, useEffectEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import AppLoading from "@/components/AppLoading";
import { useDialog } from "@/components/Dialog";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { clearSession, loadSession, saveSession, type LocalSession } from "@/lib/authLocal";
import { humanizeError, isNetworkError } from "@/lib/errors";
import { restoreEntryMember } from "@/lib/documentMemberCheck";
import { localizedJapanHoliday } from "@/lib/localizedJapanHoliday";
import { createLatestRequestGate } from "@/lib/latestRequest";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { clearScheduleMonths, readScheduleMonth, saveScheduleMonth, type MonthPreview } from "@/lib/scheduleMonthCache";
import { getCurrentLocation } from "@/lib/locationService";
import { listMembers } from "@/lib/memberService";
import { sendScheduleCollaborationNotification } from "@/lib/scheduleCollaborationClient";
import { resolveScheduleCreationNotification, type ScheduleCollaborationNotifyType } from "@/lib/scheduleCollaborationPolicy";
import { isConfirmedScheduleAssignee } from "@/lib/scheduleAssignmentPolicy";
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
import { useMemberRealtime } from "@/lib/useMemberRealtime";
import { isSupabaseConfigured } from "@/lib/supabaseConfig";
import type { FamilyMember } from "@/types/member";
import type {
  ScheduleItem,
  ScheduleCollaboration,
  ScheduleContextEvent,
  ScheduleContextVisibility,
  ScheduleRecurrenceScope,
  ScheduleReminderOffset,
  ScheduleReminderStatus,
} from "@/types/schedule";
import {
  type ScheduleFormState, type ScheduleAssigneeFilter, type ScheduleTypeFilter, type ScheduleVisibilityFilter,
  HolidayChip, scheduleToneClasses,
  scheduleInputIssue,
  addDays,
  toDateKey,
  toDateInput,
  toTimeInput,
  formatTime,
  formatDate,
} from "./schedulePresentation";

// Switching view is a primary interaction. Keep these synchronous so a first
// tap can render without a chunk request or a Suspense fallback.
import { DayView, MyTodaySection, ScheduleFilters, WeekView } from "./ScheduleExtras";
import PersonalSchedule, { usePersonalSchedule } from "./PersonalSchedule";

const ScheduleDetailPanel = dynamic(() => import("./ScheduleDetailPanel"), { ssr: false });
const ScheduleFields = dynamic(() => import("./ScheduleFields"), { ssr: false });

type ScheduleViewMode = "day" | "week" | "month";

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

const VIEW_MODES: ScheduleViewMode[] = ["month", "week", "day"];

export default function SchedulePage() {
  const { t } = useLanguage();
  return (
    <Suspense fallback={<AppLoading tone="schedule" message={t("commonLoading")} />}>
      <ScheduleContent />
    </Suspense>
  );
}

function ScheduleContent() {
  const params = useSearchParams();
  const realtime = useMemberRealtime();
  const router = useRouter();
  const dialog = useDialog();
  const toast = useToast();
  const { language, t } = useLanguage();

  const [session, setSession] = useState<LocalSession | null>(null);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [myTodayItems, setMyTodayItems] = useState<ScheduleItem[]>([]);
  // A client transition can render before history points at this route.
  // Read the destination's filters, never the previous page's query.
  const [initial] = useState(() => readScheduleLocation(params));
  const [viewMode, setViewMode] = useState(initial.view);
  const [queryItemId, setQueryItemId] = useState(initial.item);
  const [selectedDate, setSelectedDate] = useState(initial.date);
  const [searchText, setSearchText] = useState(initial.search);
  const [debouncedSearchText, setDebouncedSearchText] = useState(initial.search);
  const [assigneeFilter, setAssigneeFilter] = useState(initial.assignee);
  const [typeFilter, setTypeFilter] = useState(initial.type);
  const [visibilityFilter, setVisibilityFilter] = useState(initial.visibility);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [openOnly, setOpenOnly] = useState(initial.openOnly);
  const [rangeFailed, setRangeFailed] = useState(false);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [monthPreview, setMonthPreview] = useState<MonthPreview | null>(null);
  const [loadIssue, setLoadError] = useState<MemberLoadError | null>(null);
  const loadError = memberLoadMessage(loadIssue, language);
  const refreshError = useRefreshError(language);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const pendingWrites = useRef(new Set<string>());
  const [createOrigin, setCreateOrigin] = useState("");
  const [editOrigin, setEditOrigin] = useState("");
  const newButton = useRef<HTMLButtonElement>(null);
  const previousScroll = useRef(0);
  const createStep = useRef<"editing" | "returning" | null>(null);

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
  const [origin, setOrigin] = useState(initial.origin);
  const search = usePageSearch(loading);
  const { open: searchOpen, setOpen: setSearchOpen } = search;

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
    () => !session || viewMode === "day" ? [] : viewMode === "month"
      ? calendarDaysForMonth(range.start, range.end)
      : daysForView(range),
    [range, viewMode, session],
  );
  const hasActiveFilters =
    debouncedSearchText.trim().length > 0 ||
    assigneeFilter !== "all" ||
    typeFilter !== "all" ||
    visibilityFilter !== "all";
  const showSummary = viewMode === "month" && !searchOpen && !hasActiveFilters && !openOnly;
  const cacheMonth = viewMode === "month" && !hasActiveFilters ? range.start : null;
  const preview = showSummary && itemsLoading && monthPreview?.start === range.start.getTime()
    ? monthPreview : null;
  const { dashboard, failed: summaryFailed, refresh: refreshSummary } = usePersonalSchedule(session, showSummary);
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
  }, [hasActiveFilters, assigneeFilter, typeFilter, visibilityFilter, setSearchOpen]);

  // Back from the local create step stays on this calendar. Only the step marker
  // belongs in history. The form and its contents stay in component state.
  const handleCreateBack = useEffectEvent(() => {
    if (!createStep.current) return false;
    if (createStep.current === "editing" &&
        (pendingWrites.current.has("create") || !mayDiscard(createDirty))) {
      window.history.pushState({ scheduleCreate: true }, "");
    } else {
      restoreCalendar();
    }
    return true;
  });

  useEffect(() => {
    const readUrlState = () => {
      if (window.location.pathname !== "/schedule" || handleCreateBack()) return;
      const next = readScheduleLocation(new URLSearchParams(window.location.search));
      setOpenOnly(next.openOnly);
      setViewMode(next.view);
      setSelectedDate(next.date);
      setSearchText(next.search);
      setDebouncedSearchText(next.search);
      setTypeFilter(next.type);
      setVisibilityFilter(next.visibility);
      setAssigneeFilter(next.assignee);
      setQueryItemId(next.item);
      setOrigin(next.origin);
    };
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
    // A normalization redirect must not retire the document validation.
    if (!session || showForm || window.location.pathname !== "/schedule") return;
    const params = new URLSearchParams();
    if (origin.source) params.set("from", origin.source);
    params.set("view", viewMode);
    params.set("date", toDateInput(selectedDate));
    if (debouncedSearchText) params.set("q", debouncedSearchText);
    if (assigneeFilter !== "all") params.set("assignee", assigneeFilter);
    if (typeFilter !== "all") params.set("type", typeFilter);
    if (visibilityFilter !== "all") params.set("visibility", visibilityFilter);
    if (queryItemId) params.set("item", queryItemId);
    if (origin.source === "members" && origin.parent) params.set("membersFrom", origin.parent);
    if (openOnly) params.set("open", "1");
    const nextUrl = `/schedule?${params.toString()}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    // These filters are client state. Keep Next’s search params in sync without
    // requesting another server render or changing history depth.
    if (currentUrl !== nextUrl) window.history.replaceState(null, "", nextUrl);
  }, [
    assigneeFilter,
    debouncedSearchText,
    queryItemId,
    origin,
    session,
    showForm,
    openOnly,
    selectedDate,
    typeFilter,
    viewMode,
    visibilityFilter,
  ]);

  const readRange = useCallback(
    async (active: LocalSession, unavailable: boolean) => {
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
      const rowsPromise = unavailable ? Promise.resolve([]) : searchScheduleItems(active, {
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
        : listScheduleItems(active, todayStart, todayEnd);
      return Promise.all([rowsPromise, todayRowsPromise]);
    },
    [assigneeFilter, debouncedSearchText, hasActiveFilters, range, typeFilter, visibilityFilter],
  );

  const firstRange = useRef<{
    member: LocalSession;
    read: typeof readRange;
    result: ReturnType<typeof readRange>;
  } | null>(null);

  // Use the latest URL filters when validation finishes. An explicit
  // assignee must still be checked against the active member list first.
  const startRange = useEffectEvent((member: LocalSession) => {
    if (assigneeFilter !== "all") return;
    const result = readRange(member, false);
    // A navigation can discard this read before the effect consumes it.
    void result.catch(() => undefined);
    firstRange.current = { member, read: readRange, result };
  });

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
        const restored = await restoreEntryMember("/schedule", localSession, context);
        if (!isCurrent()) return;
        if (restored.status === "recoverable_error") throw restored.error;
        if (restored.status === "expired") {
          clearSession();
          setLoadError("chatSessionExpired");
          setLoading(false);
          return;
        }
        const fresh = restored.session;
        saveSession(fresh);
        startRange(fresh);
        setSession(fresh);
        setForm(defaultFormState(fresh));
        const rows = await listMembers(fresh);
        if (!isCurrent()) return;
        setMembers(rows);
      } catch (err) {
        if (isCurrent()) {
          setLoadError({ error: err, fallback: "chatLoadFailed" });
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }

    queueMicrotask(() => { if (!cancelled) void run(); });
    return () => {
      cancelled = true;
    };
  }, [router]);

  const refreshItems = useCallback(async (options?: { background?: boolean }) => {
    if (!session || resolvingAssignee) return;
    const background = options?.background ?? false;
    if (background && Date.now() < refreshRetryRef.current.retryAt) return;
    if (background && itemsRequestPendingRef.current) return;
    const isLatest = readRequestsRef.current.items.begin();
    const context = captureMessageCacheContext(session);
    const isCurrent = () => isLatest() && isMessageContextCurrent(context);
    itemsRequestPendingRef.current = true;
    if (!background) {
      setMonthPreview(cacheMonth ? readScheduleMonth(context, cacheMonth) : null);
      setItemsLoading(true);
    }
    try {
      const initial = firstRange.current;
      firstRange.current = null;
      const [rows, todayRows] = await (
        initial?.member === session && initial.read === readRange
          ? initial.result
          : readRange(session, assigneeUnavailable)
      );
      if (!isCurrent()) return;
      if (cacheMonth) saveScheduleMonth(context, cacheMonth, rows);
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
      return true;
    } catch (err) {
      if (!isCurrent()) return;
      if (!background) setRangeFailed(true);
      const retry = refreshRetryRef.current;
      retry.failures = Math.min(retry.failures + 1, 3);
      retry.retryAt =
        Date.now() + SCHEDULE_FALLBACK_POLL_MS * 2 ** (retry.failures - 1);
      if (!background || !retry.noticeShown) {
        retry.noticeShown = true;
        const message = refreshError(err, "chatLoadFailed");
        if (background && isNetworkError(err)) {
          toast.info(message);
        } else {
          toast.error(message);
        }
      }
      return false;
    } finally {
      if (isCurrent()) {
        itemsRequestPendingRef.current = false;
        setMonthPreview(null);
        setItemsLoading(false);
      }
    }
  }, [assigneeUnavailable, cacheMonth, readRange, refreshError, resolvingAssignee, session, toast]);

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
        void refreshSummary(true);
        const currentSelectedId = selectedItemIdRef.current;
        if (currentSelectedId) {
          void refreshSelectedScheduleDetail(currentSelectedId);
        }
      }, 180);
    },
    [refreshItems, refreshSelectedScheduleDetail, refreshSummary],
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
      if (inForeground()) scheduleRefresh(true);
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
    if (!session || !realtime || !isSupabaseConfigured()) return;

    const sb = realtime.getMemberRealtime();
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

          clearScheduleMonths(session);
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
  }, [scheduleRefresh, session, t, toast, realtime]);

  useEffect(() => {
    if (!session) return;
    return foregroundInterval(() => scheduleRefresh(false), SCHEDULE_FALLBACK_POLL_MS);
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
    finishCreate();
  }

  function finishCreate() {
    if (createStep.current === "returning") return;
    if (createStep.current === "editing" && window.history.state?.scheduleCreate) {
      createStep.current = "returning";
      window.history.back();
      return;
    }
    restoreCalendar();
  }

  function restoreCalendar() {
    createStep.current = null;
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
      clearScheduleMonths(session);
      if (creationNotification) {
        notifyScheduleCollaboration(createdItemId, creationNotification);
      }
      finishCreate();
      setForm(defaultFormState(session));
      toast.success(t("scheduleCreateSuccess"));
      await Promise.all([refreshItems(), refreshSummary()]);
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
      await Promise.all([
        refreshItems(),
        refreshSummary(),
        // A summary item can fall outside the visible calendar and today's list.
        showSummary ? refreshSelectedScheduleDetail(item.id) : undefined,
      ]);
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
      clearScheduleMonths(session);
      await Promise.all([refreshItems(), refreshSummary()]);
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
      clearScheduleMonths(session);
      await Promise.all([refreshItems(), refreshSummary()]);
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
      const context = captureMessageCacheContext(session);
      const { uploadChatAudio } = await import("@/lib/messageService");
      if (signal?.aborted || !isMessageContextCurrent(context)) return;
      if (visit !== detailVisitRef.current || currentAudience !== recordAudience.current) {
        toast.info(t("recordAudienceChanged"));
        return;
      }
      const url = await uploadChatAudio(session, blob, mimeType, signal);
      if (signal?.aborted || !isMessageContextCurrent(context)) return;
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

  function handleTodayRange() {
    setSelectedDate(startOfDay(new Date()));
  }

  const handleSelectDay = useCallback((date: Date) => {
    setSelectedDate(startOfDay(date));
    setViewMode("day");
  }, []);

  function handleQuickAdd(date: Date = selectedDate) {
    if (!session || createStep.current) return;
    const initial = defaultFormStateForDate(session, date);
    previousScroll.current = window.scrollY;
    window.history.pushState({ scheduleCreate: true }, "");
    createStep.current = "editing";
    setForm(initial);
    setCreateOrigin(JSON.stringify(initial));
    setShowForm(true);
    window.scrollTo({ top: 0 });
  }

  function handleClearFilters() {
    setOpenOnly(false);
    setSearchText("");
    setDebouncedSearchText("");
    setAssigneeFilter("all");
    setTypeFilter("all");
    setVisibilityFilter("all");
  }

  // A validated, unfiltered range is independent of the roster. Keep member
  // selection, edits and private replies gated until their options are known.
  if (loading && (!session || resolvingAssignee || (itemsLoading && !showSummary) || queryItemId || showForm)) {
    return <AppLoading tone="schedule" message={t("commonLoading")} />;
  }

  if (loadError) {
    return (
      <div className="app-page">
        {session && !origin.source && <FamilyHeader source="schedule" session={session} members={members} onRefresh={() => location.reload()} />}
        <div className="section-card text-center">
          <h1 className="text-lg font-bold text-slate-900">
            {t("scheduleTitle")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">{loadError}</p>
          <Link href="/" className="btn-primary mt-5">
            {t("chatBackHome")}
          </Link>
        </div>
        {session && <FamilyDock current="/schedule" session={session} />}
      </div>
    );
  }

  if (!session) return null;

  return (
    <div className="app-page schedule-page">
      {!showForm && !origin.source && <FamilyHeader source="schedule" session={session} members={members} pageSearch={search.menu}
        onRefresh={async () => {
          const [itemsOk, summaryOk] = await Promise.all([refreshItems(), showSummary ? refreshSummary() : true]);
          if (itemsOk === false || summaryOk === false) return false;
          return itemsOk && summaryOk;
        }} />}
      <header className="mb-3 flex items-center gap-[8px]">
        {showForm ? (
          <button
            type="button"
            className="tool-icon-button !bg-white"
            disabled={busy === "create"}
            aria-label={t("scheduleBackToCalendar")}
            onClick={cancelCreate}
          >
            <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
          </button>
        ) : origin.source ? (
          <Link href={origin.href} className="tool-icon-button !bg-white" aria-label={t(origin.label)}>
            <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
          </Link>
        ) : null}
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
        {/* A member's calendar has a back link instead of the family menu. */}
        {!showForm && origin.source ? (
          <button
            ref={search.menu.buttonRef}
            type="button"
            className="schedule-search native-press inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-600"
            disabled={loading}
            aria-expanded={searchOpen}
            aria-label={t("scheduleSearch")}
            onClick={searchOpen ? search.close : search.menu.onFind}
          >
            <MagnifyingGlassIcon className="h-5 w-5" aria-hidden="true" />
            <span>{hasActiveFilters || openOnly ? t("scheduleFiltersActive") : t("commonSearch")}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="tool-icon-button"
          ref={newButton}
          disabled={loading || busy === "create"}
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
          {showForm ? <XMarkIcon className="tool-icon" aria-hidden="true" /> : <PlusIcon className="tool-icon" aria-hidden="true" />}
        </button>
      </header>

      {!showForm ? (
        <>
          {searchOpen && !loading ? (
            <ScheduleFilters
              inputRef={search.inputRef}
              onClose={search.close}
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

          <div className="view-switch mb-1.5 grid-cols-3">
            {VIEW_MODES.map((mode) => (
              <button key={mode} type="button" aria-pressed={viewMode === mode}
                onClick={() => setViewMode(mode)}>
                {viewModeLabel(mode, t)}
              </button>
            ))}
          </div>

          {viewMode !== "month" && !searchOpen && !assigneeUnavailable && myOpenTodayItems.length > 0 &&
            !(viewMode === "day" && toDateKey(selectedDate) === toDateKey(new Date()) && !hasActiveFilters) && (
            <MyTodaySection items={myOpenTodayItems} t={t} language={language} onOpen={openScheduleItem} />
          )}

          <ScheduleRangeControl
            viewMode={viewMode}
            selectedDate={selectedDate}
            t={t}
            language={language}
            onSelectDate={setSelectedDate}
            onPrevious={handlePreviousRange}
            onNext={handleNextRange}
            onToday={handleTodayRange}
          />
        </>
      ) : null}

      {showForm && !loading ? (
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
        ) : itemsLoading && !showSummary ? (
          <div role="status" className="status-note">{t("commonLoading")}</div>
        ) : rangeFailed && !itemsLoading ? (
          <div role="alert" className="error-note flex flex-wrap items-center justify-between gap-2">
            {t("scheduleRangeError")}
            <button type="button" className="btn-secondary" onClick={() => void refreshItems()}>{t("chatRetry")}</button>
          </div>
        ) : viewMode === "month" ? (
          <MonthView
            todayKey={toDateKey(new Date())}
            groupedItems={itemsLoading ? null : groupedItems}
            preview={preview}
            visibleDays={visibleDays}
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
        {showSummary && !itemsLoading && !rangeFailed && (
          <PersonalSchedule
            dashboard={dashboard}
            today={myOpenTodayItems}
            failed={summaryFailed}
            onRetry={() => void refreshSummary()}
            onOpen={openScheduleItem}
          />
        )}
      </section>

      {!showForm && <FamilyDock current="/schedule" session={session} />}
      {selectedItem && !loading ? (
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

function ScheduleRangeControl({
  viewMode,
  selectedDate,
  t,
  language,
  onSelectDate,
  onPrevious,
  onNext,
  onToday,
}: {
  viewMode: ScheduleViewMode;
  selectedDate: Date;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onSelectDate: (date: Date) => void;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
}) {
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDate, setJumpDate] = useState("");
  const jumpRef = useRef<HTMLButtonElement>(null);
  const includesToday = rangeContainsToday(viewMode, selectedDate);
  const title = rangeTitle(viewMode, selectedDate, language);
  const holiday = viewMode !== "month" ? localizedJapanHoliday(selectedDate, language) : null;

  return (
    <section className="schedule-range mb-2">
      <div className="flex items-center gap-1">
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
          aria-label={t("scheduleJump") + " · " + title + (holiday ? " · " + holiday.name : "")}
          onClick={() => {
            setJumpDate(toDateInput(selectedDate));
            setJumpOpen(!jumpOpen);
          }}
        >
          <span>{title}</span>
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

const MonthView = memo(function MonthView({
  todayKey,
  groupedItems,
  preview,
  visibleDays,
  selectedDate,
  t,
  language,
  onSelectDay,
  onOpen,
}: {
  todayKey: string;
  groupedItems: Map<string, ScheduleItem[]> | null;
  preview: MonthPreview | null;
  visibleDays: Date[];
  selectedDate: Date;
  t: ReturnType<typeof useLanguage>["t"];
  language: ReturnType<typeof useLanguage>["language"];
  onSelectDay: (date: Date) => void;
  onOpen: (itemId: string) => void;
}) {
  const selectedKey = toDateKey(selectedDate);
  const selectedMonth = selectedDate.getMonth();
  const weekDayLabels = useMemo(() => monthWeekdays(language), [language]);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {!groupedItems && (
        <p role="status" className="px-3 py-1.5 text-xs text-slate-600">
          {t(preview ? "scheduleCachedCounts" : "commonLoading")}
        </p>
      )}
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
          const dayItems = groupedItems?.get(key) ?? [];
          const isToday = key === todayKey;
          const isSelected = key === selectedKey;
          const holiday = localizedJapanHoliday(day, language);
          const isCurrentMonth = day.getMonth() === selectedMonth;
          const cachedCount = isCurrentMonth ? preview?.counts[day.getDate() - 1] : undefined;
          const isLastColumn = index % 7 === 6;
          const isLastRow = index >= visibleDays.length - 7;
          const visibleItems = dayItems.length > 3 ? dayItems.slice(0, 3) : dayItems;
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
                aria-label={isCurrentMonth && (groupedItems || preview) ? `${formatDate(day, language)} ${t("scheduleItemCount", {
                  count: cachedCount ?? dayItems.length,
                })}` : t("schedulePickDay", { date: formatDate(day, language) })}
                aria-describedby={isCurrentMonth && holiday ? "holiday-" + key : undefined}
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
                      <span aria-hidden>{holiday.shortName}</span>
                      <span className="sr-only" id={"holiday-" + key}>{holiday.name}</span>
                    </span>
                  ) : isToday ? (
                    <span className="max-w-full truncate text-[10px] font-semibold leading-4 text-brand-700">
                      {t("scheduleTodayButton")}
                    </span>
                  ) : null}
                </div>
                <div className="mt-1 flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
                  {!!cachedCount && (
                    <span aria-hidden className="self-center rounded-md bg-brand-50 px-1.5 text-xs font-semibold tabular-nums text-brand-800">
                      {cachedCount}
                    </span>
                  )}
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
});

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

function readScheduleLocation(params: Pick<URLSearchParams, "get" | "getAll">) {
  return {
    view: parseViewMode(params.get("view")),
    date: parseDateParam(params.get("date")),
    search: (params.get("q") ?? "").trim().slice(0, 40),
    type: parseTypeFilter(params.get("type")),
    visibility: parseVisibilityFilter(params.get("visibility")),
    assignee: parseAssigneeFilter(params.getAll("assignee")),
    item: params.get("item"),
    openOnly: params.get("open") === "1",
    origin: pageOrigin(params),
  };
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

function daysForView(range: ReturnType<typeof getRange>): Date[] {
  const days: Date[] = [];
  for (let day = range.start; day < range.end; day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

function calendarDaysForMonth(monthStart: Date, monthEnd: Date): Date[] {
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
