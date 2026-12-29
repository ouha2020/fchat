"use client";

import { memberLoadMessage, type MemberLoadError } from "@/lib/memberLoadError";

import { ArrowLeftIcon, ShieldCheckIcon, KeyIcon, BellIcon, EyeIcon, EyeSlashIcon as EyeOffIcon } from "@heroicons/react/24/outline";
import { HomeIcon, UsersIcon, UserIcon } from "@/components/ui/FamilyIcons";

import Link from "next/link";
import { createLatestRequestGate } from "@/lib/latestRequest";
import { pageOrigin } from "@/lib/pageOrigin";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import AppLoading from "@/components/AppLoading";
import { useLanguage } from "@/components/LanguageProvider";
import { GuardianInvite, MemberSafetySettings } from "@/components/MemberSafetySettings";
import { useDialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import {
  resetFamilyCodeWithAccount,
  setJoinEnabledWithAccount,
  updateAccountPassword,
  updateFamilyNameWithAccount,
} from "@/lib/accountClient";
import { clearSession, loadSession, saveSession, updateSession, type LocalSession } from "@/lib/authLocal";
import { getChatBackground, resetChatBackground } from "@/lib/chatBackground";
import { humanizeError } from "@/lib/errors";
import { fetchFamilySettings } from "@/lib/familyService";
import { validateMemberPage } from "@/lib/documentMemberCheck";
import LanguagePicker from "@/components/ui/LanguagePicker";
import { assertMessageContext, captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import {
  currentPushEndpoint,
  fetchPushDiagnostics,
  isPushReady,
  isPushSubscriptionExpired,
  pushNotificationErrorMessage,
  type PushDiagnostics,
} from "@/lib/pushNotificationService";
import { getScheduleReminderHealth } from "@/lib/scheduleService";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";
import { usePushNotificationControls } from "@/lib/usePushNotificationControls";
import type { ScheduleReminderHealth } from "@/types/schedule";

export default function SettingsPage() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  const [session, setSession] = useState<LocalSession | null>(null);
  const [joinOn, setJoinOn] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadIssue, setLoadError] = useState<MemberLoadError | null>(null);
  const loadError = memberLoadMessage(loadIssue, language);
  const [retryNonce, setRetryNonce] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [hasWallpaper, setHasWallpaper] = useState(false);
  const [showFamilyCode, setShowFamilyCode] = useState(false);
  const ownerAction = useRef(false);
  const copyPending = useRef(false);
  const diagnosticsRequests = useRef(createLatestRequestGate());
  const [diagFailed, setDiagFailed] = useState(false);
  // Settings reads the server state below. Never re-save an endpoint while diagnosing it.
  const push = usePushNotificationControls(session, { syncOnResume: false });

  useEffect(() => {
    if (!showFamilyCode) return;
    const hide = () => setShowFamilyCode(false);
    const timeout = window.setTimeout(hide, 30000);
    const onVisibility = () => { if (document.hidden) hide(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", hide);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", hide);
    };
  }, [showFamilyCode]);
  const [diagnostics, setDiagnostics] = useState<PushDiagnostics | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [reminderHealth, setReminderHealth] =
    useState<ScheduleReminderHealth | null>(null);
  const [reminderHealthLoading, setReminderHealthLoading] = useState(false);
  const endpoint = currentPushEndpoint(diagnostics);
  const permission = diagFailed || diagLoading || !diagnostics
    ? push.support?.permission : diagnostics.permission;
  const blocked = permission === "denied";
  const pushReady = !diagFailed && !blocked && isPushReady(diagnostics);
  const needsRenewal = !diagFailed && diagnostics?.subscriptionExists &&
    (endpoint?.disabled_reason === "gone" || isPushSubscriptionExpired(diagnostics.subscriptionExpiration));
  const pushStatus = diagLoading ? t("commonLoading")
    : diagFailed || !diagnostics ? t("settingsUnknownPush")
    : blocked ? t("settingsPushBlocked")
    : needsRenewal ? t("settingsPushRenew")
    : pushReady ? t("settingsPushOn") : t("settingsPushOff");

  const loadDiagnostics = useCallback(async () => {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    const latest = diagnosticsRequests.current.begin();
    const current = () => latest() && isMessageContextCurrent(context);
    setDiagLoading(true);
    try {
      const result = await fetchPushDiagnostics(session);
      if (!current()) return;
      setDiagnostics(result);
      setDiagFailed(false);
    } catch {
      if (current()) setDiagFailed(true);
    } finally {
      if (current()) setDiagLoading(false);
    }
  }, [session]);

  async function handleTestNotification() {
    if (!session || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    setBusy("test");
    try {
      const options: NotificationOptions = {
        body: t("settingsPushDiagnosticsTestSuccess"),
        icon: "/icon.png",
        badge: "/ui-icons/notification-badge.png",
        tag: "family-chat-test",
      };
      const reg = await navigator.serviceWorker?.getRegistration("/");
      if (reg?.showNotification) {
        await reg.showNotification(t("settingsPushTitle"), options);
      } else {
        new Notification(t("settingsPushTitle"), options);
      }
      toast.success(t("settingsPushDiagnosticsTestSuccess"));
    } catch {
      toast.error(t("settingsPushDiagnosticsTestFailed"));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setShowFamilyCode(false);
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
        const fresh = await validateMemberPage("/settings", localSession, context);
        if (!isCurrent()) return;
        if (!fresh) {
          clearSession();
          setSession(null);
          setLoadError("chatSessionExpired");
          setLoading(false);
          return;
        }
        saveSession(fresh);
        setSession(fresh);
        setHasWallpaper(!!getChatBackground(fresh.family_id, fresh.member_id));
        const row = await fetchFamilySettings(fresh);
        if (!isCurrent()) return;
        if (row) {
          setJoinOn(row.join_enabled);
          const active = loadSession();
          if (active && (row.name !== active.family_name || row.family_code !== active.family_code)) {
            const next = updateSession({
              family_name: row.name,
              family_code: row.family_code,
            });
            if (next) setSession(next);
          }
        }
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
  }, [retryNonce, router]);

  // The background section appears only after the member has been validated.
  useEffect(() => {
    if (loading || !hasWallpaper || window.location.hash !== "#chat-background") return;
    const section = document.getElementById("chat-background");
    section?.scrollIntoView({ block: "center" });
    section?.querySelector("button")?.focus({ preventScroll: true });
  }, [loading, hasWallpaper]);

  useEffect(() => {
    const requests = diagnosticsRequests.current;
    if (session && push.support?.supported) {
      void loadDiagnostics();
    }
    return () => requests.invalidate();
  }, [session, loadDiagnostics, push.support]);

  async function withOwnerAccount(action: string, fn: () => Promise<void>) {
    if (!session?.is_admin) {
      toast.info(t("settingsAdminOnly"));
      return;
    }
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    if (ownerAction.current || busy) return;
    ownerAction.current = true;
    setBusy(action);
    try {
      const { data } = await getSupabaseAuth().auth.getSession();
      if (!isMessageContextCurrent(context)) return;
      if (!data.session) {
        toast.info(t("authNeedOwnerLogin"));
        router.push("/login");
        return;
      }
      await fn();
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
    } finally {
      ownerAction.current = false;
      if (isMessageContextCurrent(context)) setBusy(null);
    }
  }

  async function loadReminderHealth() {
    if (!session?.is_admin) return;
    const context = captureMessageCacheContext(session);
    setReminderHealthLoading(true);
    try {
      const result = await getScheduleReminderHealth(session);
      if (isMessageContextCurrent(context)) setReminderHealth(result);
    } catch (err) {
      if (isMessageContextCurrent(context)) toast.error(humanizeError(err, language));
    } finally {
      if (isMessageContextCurrent(context)) setReminderHealthLoading(false);
    }
  }

  async function handleChangeAccountPassword() {
    if (!session?.is_admin) {
      toast.info(t("settingsAdminOnly"));
      return;
    }
    const context = captureMessageCacheContext(session);
    await withOwnerAccount("changeAccountPassword", async () => {
      const saved = await dialog.accountPassword((password) => {
        assertMessageContext(context);
        return updateAccountPassword(password);
      });
      if (!saved || !isMessageContextCurrent(context)) return;
      toast.success(t("settingsAccountPasswordChanged"));
      await getSupabaseAuth().auth.signOut();
      if (isMessageContextCurrent(context)) router.replace("/login?reset=1");
    });
  }

  async function handleRename() {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    const newName = await dialog.prompt({
      title: t("settingsRenameFamily"),
      message: t("settingsRenamePrompt"),
      defaultValue: session.family_name,
      validate: (v) => (!v.trim() ? t("error_family_name_required") : null),
    });
    if (!newName || !newName.trim() || !isMessageContextCurrent(context)) return;
    if (newName.trim() === session.family_name) return;
    await withOwnerAccount(t("settingsRenameFamily"), async () => {
      await updateFamilyNameWithAccount(session, newName.trim());
      if (!isMessageContextCurrent(context)) return;
      const next = updateSession({ family_name: newName.trim() });
      if (next) setSession(next);
      toast.success(t("settingsFamilySaved"));
    });
  }

  async function handleResetCode() {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    const ok = await dialog.confirm({
      title: t("settingsResetCode"),
      message: t("settingsResetCodeConfirm"),
      danger: true,
    });
    if (!ok || !isMessageContextCurrent(context)) return;
    await withOwnerAccount(t("settingsResetCode"), async () => {
      const newCode = await resetFamilyCodeWithAccount(session);
      if (!isMessageContextCurrent(context)) return;
      setShowFamilyCode(false);
      toast.success(t("settingsCodeChanged"));
      const next = updateSession({ family_code: newCode });
      if (next) setSession(next);
    });
  }

  async function handleCopy(kind: "code" | "invite") {
    if (!session?.is_admin) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    if (copyPending.current || ownerAction.current) return;
    copyPending.current = true;
    try {
      if (!navigator.clipboard?.writeText) {
        toast.error(t("settingsCopyUnsupported"));
        return;
      }
      const text = kind === "code"
        ? session.family_code
        : t("settingsInviteText", { code: session.family_code, family: session.family_name });
      await navigator.clipboard.writeText(text);
      if (isMessageContextCurrent(context)) {
        toast.success(t(kind === "code" ? "settingsFamilyCodeCopied" : "settingsInviteCopied"));
      }
    } catch {
      if (isMessageContextCurrent(context)) toast.error(t("settingsCopyFailed"));
    } finally {
      copyPending.current = false;
    }
  }

  async function handleToggleJoin(next: boolean) {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    await withOwnerAccount(next ? t("settingsEnableJoin") : t("settingsDisableJoin"), async () => {
      await setJoinEnabledWithAccount(session, next);
      if (!isMessageContextCurrent(context)) return;
      setJoinOn(next);
      toast.success(t(next ? "settingsJoiningOn" : "settingsJoiningOff"));
    });
  }

  async function handleSwitch() {
    if (!session) return;
    const context = captureMessageCacheContext(session);
    const ok = await dialog.confirm({
      title: t("settingsSwitchFamily"),
      message: t("settingsSwitchConfirm"),
      danger: true,
    });
    if (!ok || !isMessageContextCurrent(context)) return;
    setShowFamilyCode(false);
    setBusy("switch");
    clearSession();
    try {
      await getSupabaseAuth().auth.signOut();
    } catch (err) {
      toast.error(humanizeError(err, language));
    } finally {
      router.replace("/");
    }
  }

  async function handleEnablePush() {
    if (!session) return;
    setBusy("push");
    try {
      await push.enable();
      toast.success(t("settingsPushEnabledAlert"));
    } catch (err) {
      toast.error(pushNotificationErrorMessage(err, t));
    } finally {
      setBusy(null);
    }
  }

  async function handleDisablePush() {
    if (!session) return;
    setBusy("push");
    try {
      await push.disable();
      toast.success(t("settingsPushDisabledAlert"));
    } catch {
      toast.error(t("settingsPushDisableFailed"));
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return <AppLoading tone="settings" message={t("commonLoading")} />;
  }

  if (loadError) {
    return (
      <main className="min-h-dvh bg-[#f8f7f3] px-4 py-6 text-slate-900">
        <div className="mx-auto w-full max-w-2xl rounded-[26px] bg-white/95 p-5 text-center shadow-none ring-1 ring-[#e8e9e2]">
          <h1 className="text-lg font-bold text-slate-900">
            {t("chatLoadFailedTitle")}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#59635b]">
            {loadError}
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              className="btn-primary"
              onClick={() => setRetryNonce((value) => value + 1)}
            >
              {t("chatRetry")}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                clearSession();
                router.replace("/");
              }}
            >
              {t("chatBackHome")}
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!session) return null;
  const canManageFamily = session.is_admin;

  return (
    <main className="min-h-dvh overflow-x-hidden bg-[#f8f7f3] text-slate-900">
      <div
        className="mx-auto w-full max-w-3xl px-4 pb-8 sm:px-6"
        style={{
          paddingTop: "max(env(safe-area-inset-top), 14px)",
          paddingBottom: "calc(env(safe-area-inset-bottom) + 28px)",
        }}
      >
        <SettingsHeader session={session} />

        <SettingsSection title={canManageFamily ? t("membersFamilySettings") : t("settingsFamilyName")}>
          <SettingsGroup>
            <SettingsRow
              label={t("settingsFamilyName")}
              value={session.family_name}
            />
            {canManageFamily ? (
              <SettingsRow
                label={t("settingsFamilyCode")}
                value={
                  <span className="settings-family-code">
                    <span className="settings-family-code-text select-all text-ink">
                      {showFamilyCode
                        ? session.family_code
                        : maskFamilyCode(session.family_code)}
                    </span>
                    <IconButton
                      ariaLabel={
                        showFamilyCode
                          ? t("settingsHideFamilyCode")
                          : t("settingsShowFamilyCode")
                      }
                      title={
                        showFamilyCode
                          ? t("settingsHideFamilyCode")
                          : t("settingsShowFamilyCode")
                      }
                      pressed={showFamilyCode}
                      onClick={() => setShowFamilyCode((visible) => !visible)}
                    >
                      {showFamilyCode ? <EyeOffIcon className="h-5 w-5" aria-hidden="true" /> : <EyeIcon className="h-5 w-5" aria-hidden="true" />}
                    </IconButton>
                  </span>
                }
              />
            ) : null}
          </SettingsGroup>

          {canManageFamily ? (
            <>
              {showFamilyCode && <p className="field-hint" role="status">{t("settingsHideCodeNote")}</p>}
              {!joinOn && <p className="warning-note mt-2">{t("membersInviteClosed")}</p>}
              <div className="settings-action-grid">
                <SoftButton disabled={!!busy} onClick={() => void handleCopy("code")}>{t("settingsCopyCode")}</SoftButton>
                <SoftButton disabled={!!busy} onClick={() => void handleCopy("invite")}>{t("settingsCopyInvite")}</SoftButton>
              </div>
              {joinOn && <GuardianInvite key={session.family_code} session={session} disabled={!!busy} />}
            </>
          ) : (
            <InfoPanel className="mt-3">
              {t("settingsIdentityNote")}
            </InfoPanel>
          )}

        </SettingsSection>

        <SettingsSection title={t("settingsMyProfile")}>
          <SettingsGroup>
            <SettingsRow label={t("settingsMyNickname")} value={session.nickname} />
            <SettingsRow
              label={t("settingsMyRole")}
              value={
                {
                  father: t("roleFather"),
                  mother: t("roleMother"),
                  child: t("roleChild"),
                }[session.role]
              }
            />
            <SettingsRow
              label={t("settingsIsAdmin")}
              value={session.is_admin ? t("commonYes") : t("commonNo")}
            />
          </SettingsGroup>
          <SettingsProfileLinks />
        </SettingsSection>

        {hasWallpaper && (
          <SettingsSection id="chat-background" title={t("wallpaperTitle")} description={t("wallpaperHowTo")}>
            <SettingsGroup>
              <ActionRow label={t("wallpaperReset")} disabled={!!busy} onClick={async () => {
                const context = captureMessageCacheContext(session);
                const ok = await dialog.confirm({ title: t("wallpaperReset"), message: t("wallpaperResetNote") });
                if (!ok || !isMessageContextCurrent(context)) return;
                if (!resetChatBackground(session.family_id, session.member_id)) {
                  toast.error(t("wallpaperFailed"));
                  return;
                }
                setHasWallpaper(false);
                toast.success(t("wallpaperRestored"));
              }} />
            </SettingsGroup>
          </SettingsSection>
        )}

        <SettingsSection title={t("safetyTitle")}>
          <MemberSafetySettings key={session.member_id} session={session} />
        </SettingsSection>

        <SettingsSection title={t("settingsLanguage")}>
          <LanguagePicker />
        </SettingsSection>

        <SettingsSection
          title={t("settingsPushTitle")}
          description={t("settingsPushDescription")}
        >
          {!push.support ? (
            <InfoPanel>{t("commonLoading")}</InfoPanel>
          ) : push.support.reason === "ios_not_standalone" ? (
            <InfoPanel tone="green">
              <p className="font-semibold text-slate-900">
                {t("settingsPushIosGuideTitle")}
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                <li>{t("settingsPushIosGuide1")}</li>
                <li>{t("settingsPushIosGuide2")}</li>
                <li>{t("settingsPushIosGuide3")}</li>
                <li>{t("settingsPushIosGuide4")}</li>
                <li>{t("settingsPushIosGuide5")}</li>
              </ol>
            </InfoPanel>
          ) : push.support.supported ? (
            <>
              <SettingsGroup>
                <SettingsRow
                  label={t("settingsPushNewMessages")}
                  value={
                    <span role="status" aria-atomic="true">
                      <StatusBadge ok={pushReady && !diagLoading}>{pushStatus}</StatusBadge>
                    </span>
                  }
                />
              </SettingsGroup>
              <div className="settings-action-grid mt-3">
                <SoftButton
                  variant="primary"
                  disabled={!!busy || push.busy || pushReady || blocked || diagLoading}
                  onClick={handleEnablePush}
                >
                  {busy === "push" && !pushReady ? t("commonLoading") : t("settingsPushEnable")}
                </SoftButton>
                <SoftButton
                  disabled={!!busy || push.busy || !push.enabled}
                  onClick={handleDisablePush}
                >
                  {t("settingsPushDisable")}
                </SoftButton>
              </div>
              {blocked ? (
                <InfoPanel tone="danger" className="mt-3">
                  {t("settingsPushDenied")}
                </InfoPanel>
              ) : needsRenewal ? (
                <InfoPanel className="mt-3">
                  {t("settingsPushNeedsRenewal")}
                </InfoPanel>
              ) : null}
              <InfoPanel className="mt-3">
                {t("settingsPushPrivacyNote")}
              </InfoPanel>
            </>
          ) : (
            <InfoPanel>
              {push.support.reason === "missing_vapid_key"
                ? t("settingsPushMissingConfig")
                : t("settingsPushUnsupported")}
            </InfoPanel>
          )}
        </SettingsSection>

        {push.support?.supported && diagFailed && (
          <div className="warning-note mt-3 flex flex-wrap items-center justify-between gap-1" role="status">
            {t("settingsDiagError")}
            <button className="btn-ghost" type="button" disabled={diagLoading} onClick={() => void loadDiagnostics()}>
              {diagLoading ? t("commonLoading") : t("chatRetry")}
            </button>
          </div>
        )}
        {push.support?.supported && diagnostics && !diagFailed ? (
          <details className="surface-group mt-5">
            <summary className="min-h-14 cursor-pointer px-4 py-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">{t("settingsPushDiagnostics")}</summary>
            <SettingsGroup>
              <DiagRow
                label={t("settingsPushDiagnosticsPermission")}
                value={
                  diagnostics.permission === "granted"
                    ? t("settingsPushDiagnosticsPermissionGranted")
                    : diagnostics.permission === "denied"
                      ? t("settingsPushDiagnosticsPermissionDenied")
                      : t("settingsPushDiagnosticsPermissionDefault")
                }
                ok={diagnostics.permission === "granted"}
              />
              <DiagRow
                label={t("settingsPushDiagnosticsSW")}
                value={
                  diagnostics.swRegistered
                    ? t("settingsPushDiagnosticsSWRegistered")
                    : t("settingsPushDiagnosticsSWNotRegistered")
                }
                ok={diagnostics.swRegistered}
              />
              <DiagRow
                label={t("settingsPushDiagnosticsSubscription")}
                value={
                  diagnostics.subscriptionExists
                    ? t("settingsPushDiagnosticsSubscriptionActive")
                    : t("settingsPushDiagnosticsSubscriptionNone")
                }
                ok={diagnostics.subscriptionExists}
              />
              <DiagRow
                label={t("settingsPushDiagnosticsEndpoint")}
                value={
                  pushReady
                    ? t("settingsPushDiagnosticsEndpointSaved")
                    : endpoint
                      ? t("settingsPushDiagnosticsEndpointInactive")
                      : diagnostics.subscriptionEndpointFingerprint
                        ? t("settingsPushDiagnosticsEndpointNotSaved")
                        : "-"
                }
                ok={pushReady}
              />
              <DiagRow
                label={t("settingsPushDiagnosticsPlatform")}
                value={diagnostics.platform}
                ok={true}
              />
              <DiagRow
                label={t("settingsPushDiagnosticsLastNotified")}
                value={
                  endpoint?.last_notified_at
                    ? new Date(endpoint.last_notified_at).toLocaleString()
                    : t("settingsPushDiagnosticsNever")
                }
                ok={true}
              />
              {diagnostics.presence ? (
                <DiagRow
                  label={t("settingsPushDiagnosticsPresence")}
                  value={
                    diagnostics.presence.is_active
                      ? t("commonYes")
                      : t("commonNo")
                  }
                  ok={diagnostics.presence.is_active}
                />
              ) : null}
            </SettingsGroup>

            <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <SoftButton
                disabled={!!busy || diagLoading || permission !== "granted"}
                onClick={handleTestNotification}
              >
                {busy === "test"
                  ? t("commonLoading")
                  : t("settingsPushDiagnosticsTestButton")}
              </SoftButton>
              <SoftButton
                disabled={!!busy || diagLoading}
                onClick={loadDiagnostics}
              >
                {diagLoading ? t("commonLoading") : t("settingsPushRecheck")}
              </SoftButton>
            </div>

            {diagnostics.platform === "android" ? (
              <InfoPanel tone="green" className="mt-3">
                <p className="font-semibold text-slate-900">
                  {t("settingsPushDiagnosticsAndroidTip")}
                </p>
                <p className="mt-1 text-[#59635b]">
                  {t("settingsPushDiagnosticsAndroidTipText")}
                </p>
              </InfoPanel>
            ) : null}
          </details>
        ) : null}

        {canManageFamily ? (
          <SettingsSection title={t("settingsAdminActions")}>
            <SettingsGroup>
              <ActionRow
                label={t("settingsRenameFamily")}
                disabled={!!busy}
                onClick={handleRename}
              />
              <ActionRow
                danger
                label={t("settingsResetCode")}
                disabled={!!busy}
                onClick={handleResetCode}
              />
              <ActionRow
                label={busy === "changeAccountPassword" ? t("commonLoading") : t("settingsChangeAccountPassword")}
                disabled={!!busy}
                onClick={handleChangeAccountPassword}
              />
              <ToggleRow
                label={t("settingsAllowJoin")}
                checked={joinOn}
                disabled={!!busy}
                onChange={handleToggleJoin}
              />
            </SettingsGroup>
            <InfoPanel tone="blue" className="mt-3">
              {t("settingsOwnerNote")}
            </InfoPanel>

            <div className="mt-3 rounded-[18px] bg-white/95 p-3 shadow-none ring-1 ring-[#e8e9e2]">
              <div className="flex min-w-0 items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-slate-900">
                    {t("scheduleReminderHealthTitle")}
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-[#667067]">
                    {t("scheduleReminderHealthDescription")}
                  </p>
                </div>
                <SoftButton
                  className="shrink-0 px-3"
                  disabled={reminderHealthLoading}
                  onClick={loadReminderHealth}
                >
                  {reminderHealthLoading ? t("commonLoading") : t("chatRetry")}
                </SoftButton>
              </div>
              {reminderHealth ? (
                <ReminderHealthPanel health={reminderHealth} t={t} />
              ) : null}
            </div>
          </SettingsSection>
        ) : null}

        <SettingsSection title={t("settingsSession")}>
          <SettingsGroup>
            <ActionRow
              danger
              label={t("settingsSwitchFamily")}
              disabled={!!busy}
              onClick={handleSwitch}
            />
          </SettingsGroup>
        </SettingsSection>
      </div>
    </main>
  );
}

function SettingsProfileLinks() {
  const { t } = useLanguage();
  const { source } = pageOrigin(useSearchParams());
  return (
    <nav className="settings-action-grid [&>:only-child]:col-span-full" aria-label={t("settingsMyProfile")}>
      {source !== "me" && <Link href="/me" className="btn-secondary">{t("meTitle")}</Link>}
      {source !== "members" && <Link href="/members" className="btn-secondary">{t("chatMembers")}</Link>}
    </nav>
  );
}

function SettingsHeader({ session }: { session: LocalSession }) {
  const { t } = useLanguage();
  const origin = pageOrigin(useSearchParams());
  return (
    <header className="mb-5 flex min-h-11 items-center gap-3">
      <Link
        href={origin.href}
        className="tool-icon-button !bg-white"
        aria-label={t(origin.label)}
      >
        <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="page-title">{t("settingsTitle")}</h1>
        <p className="mt-1 truncate text-xs text-slate-500">{session.family_name} · {session.nickname}</p>
      </div>
      {origin.source && (
        <Link href="/chat" className="btn-ghost shrink-0 px-3">{t("settingsChatLink")}</Link>
      )}
    </header>
  );
}

function ReminderHealthPanel({
  health,
  t,
}: {
  health: ScheduleReminderHealth;
  t: ReturnType<typeof useLanguage>["t"];
}) {
  const rows = [
    [t("scheduleReminderStatusPending"), health.pending],
    [t("scheduleReminderStatusSent"), health.sent],
    [t("scheduleReminderStatusFailed"), health.failed],
    [t("scheduleReminderStatusGone"), health.gone],
    [t("scheduleReminderStatusSkipped"), health.skipped],
  ] as const;

  return (
    <div className="mt-3 space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="rounded-2xl bg-[#f8f7f3] p-2.5 text-center shadow-none ring-1 ring-[#e8e9e2]"
          >
            <div className="text-lg font-bold leading-tight text-slate-900">
              {value}
            </div>
            <div className="mt-1 truncate text-xs text-[#667067]">{label}</div>
          </div>
        ))}
      </div>
      <div className="rounded-2xl bg-[#f8f7f3] p-3 text-sm ring-1 ring-[#e8e9e2]">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0 truncate font-semibold text-slate-800">
            {t("scheduleReminderPrivateFailureCount")}
          </span>
          <span className="shrink-0 text-[#59635b]">{health.private_failed}</span>
        </div>
        <p className="mt-1 text-xs leading-5 text-[#667067]">
          {t("scheduleReminderHealthPrivacyNote")}
        </p>
      </div>
      {health.recentFailures.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-slate-900">
            {t("scheduleReminderRecentFailures")}
          </h4>
          {health.recentFailures.slice(0, 5).map((failure) => (
            <div
              key={failure.deliveryId}
              className="rounded-2xl bg-[#f8f7f3] p-3 text-xs text-[#59635b] ring-1 ring-[#e8e9e2]"
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 truncate font-mono">
                  {failure.deliveryId.slice(0, 8)}
                </span>
                <span className="shrink-0">{failure.status}</span>
              </div>
              <div className="mt-1">
                {t("scheduleReminderAttemptCount")}: {failure.attemptCount}
              </div>
              {failure.nextRetryAt ? (
                <div className="mt-1">
                  {t("scheduleReminderNextRetryAt")}:{" "}
                  {new Date(failure.nextRetryAt).toLocaleString()}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl bg-[#f8f7f3] p-3 text-sm text-[#667067] ring-1 ring-[#e8e9e2]">
          {t("scheduleReminderNoRecentFailures")}
        </p>
      )}
    </div>
  );
}

function maskFamilyCode(code: string): string {
  return "•".repeat(Math.max(code.length, 6));
}

function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title?: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="section-card mt-3">
      {title ? (
        <div className="mb-3">
          <h2 className="text-base font-semibold text-ink">
            {title}
          </h2>
          {description ? (
            <p className="mt-1 text-sm leading-6 text-[#59635b]">
              {description}
            </p>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function SettingsGroup({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-1">
      {children}
    </div>
  );
}

function SettingsRow({ label, value }: { label: string; value: ReactNode }) {
  const { t } = useLanguage();
  const Icon = label === t("settingsFamilyName") ? HomeIcon
    : label === t("settingsFamilyCode") ? KeyIcon
    : label === t("settingsMyNickname") ? UserIcon
    : label === t("settingsMyRole") ? UsersIcon
    : label === t("settingsIsAdmin") ? ShieldCheckIcon : BellIcon;
  return (
    <div className="settings-row min-h-11 !items-center !px-0">
      <span className="settings-row-label flex items-center gap-2 !text-slate-700">
        <Icon className="h-6 w-6 shrink-0" aria-hidden="true" />
        {label}
      </span>
      <span className="settings-row-value !text-base text-ink [overflow-wrap:anywhere]">
        {value}
      </span>
    </div>
  );
}

function ActionRow({
  label,
  disabled,
  danger = false,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition last:border-b-0 active:translate-y-px active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#52752d] disabled:cursor-not-allowed disabled:opacity-50 ${
        danger ? "text-rose-700" : "text-slate-800 hover:bg-[#f2f8e8]"
      }`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="min-w-0 break-words">{label}</span>
    </button>
  );
}

function ToggleRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-[56px] items-center justify-between gap-3 px-0 py-3 transition active:translate-y-px active:scale-[0.985] last:border-b-0">
      <span className="min-w-0 break-words text-sm font-semibold text-slate-800">
        {label}
      </span>
      <span className="relative inline-flex h-8 w-[52px] shrink-0 items-center">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="absolute inset-0 rounded-full bg-[#e3e5df] transition peer-checked:bg-[#b5de75] peer-focus-visible:ring-2 peer-focus-visible:ring-[#52752d] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white peer-disabled:opacity-50" />
        <span className="absolute left-1 h-6 w-6 rounded-full bg-white shadow-none transition peer-checked:translate-x-5 peer-disabled:opacity-80" />
      </span>
    </label>
  );
}

function SoftButton({
  children,
  disabled,
  variant = "secondary",
  className = "",
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  variant?: "primary" | "secondary";
  className?: string;
  onClick: () => void;
}) {
  const tone =
    variant === "primary"
      ? "btn-primary"
      : "btn-secondary";
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 min-w-0 items-center justify-center rounded-xl px-4 text-sm font-semibold transition active:translate-y-px active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52752d] disabled:cursor-not-allowed disabled:opacity-50 ${tone} ${className}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="min-w-0 break-words">{children}</span>
    </button>
  );
}

function InfoPanel({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "green" | "blue" | "danger";
  className?: string;
}) {
  const toneClass = {
    neutral: "bg-stone-50 text-slate-600 ring-transparent",
    green: "bg-[#eaf5d5] text-[#3f5d24] ring-[#d8edb3]",
    blue: "bg-sky-50/90 text-sky-800 ring-sky-100",
    danger: "bg-rose-50/90 text-rose-700 ring-rose-100",
  }[tone];
  return (
    <div className={`rounded-[18px] px-3.5 py-3 text-sm leading-6 ring-1 ${toneClass} ${className}`}>
      {children}
    </div>
  );
}

function StatusBadge({
  ok,
  children,
}: {
  ok: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs font-bold ${
        ok
          ? "bg-[#eaf5d5] text-[#293d1d]"
          : "bg-[#f3f3ee] text-[#667067]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
          ok ? "bg-[#b5de75]" : "bg-[#8fa08f]"
        }`}
      />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

function IconButton({
  children,
  ariaLabel,
  title,
  pressed,
  onClick,
}: {
  children: ReactNode;
  ariaLabel: string;
  title: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#eaf5d5] text-[#293d1d] transition hover:bg-[#eaf5d5] hover:text-[#293d1d] active:translate-y-px active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52752d]"
      aria-label={ariaLabel}
      title={title}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function DiagRow({
  label,
  value,
  ok,
}: {
  label: string;
  value: string;
  ok: boolean;
}) {
  return (
    <div className="flex min-h-[56px] items-center justify-between gap-3 px-0 py-3 last:border-b-0">
      <span className="min-w-0 max-w-[55%] break-words text-base font-medium text-slate-800">
        {label}
      </span>
      <span
        className={`inline-flex min-w-0 items-center justify-end gap-2 text-right text-sm font-semibold leading-5 ${
          ok ? "text-[#4f7d47]" : "text-rose-600"
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${
            ok ? "bg-[#b5de75]" : "bg-rose-400"
          }`}
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
      </span>
    </div>
  );
}
