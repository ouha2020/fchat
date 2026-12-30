"use client";

import { KeyIcon, EyeIcon, EyeSlashIcon as EyeOffIcon } from "@heroicons/react/24/outline";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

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
import { clearSession, updateSession, type LocalSession } from "@/lib/authLocal";
import { getChatBackground, resetChatBackground } from "@/lib/chatBackground";
import { humanizeError } from "@/lib/errors";
import { fetchFamilySettings } from "@/lib/familyService";
import { assertMessageContext, captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";

export default function ProfileSettings({ session, onSessionChange, profileReady }: {
  session: LocalSession;
  onSessionChange: (value: LocalSession) => void;
  profileReady: boolean;
}) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const dialog = useDialog();
  const toast = useToast();
  const [joinOn, setJoinOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [hasWallpaper, setHasWallpaper] = useState(() => !!getChatBackground(session.family_id, session.member_id));
  const [showFamilyCode, setShowFamilyCode] = useState(false);
  const ownerAction = useRef(false);
  const copyPending = useRef(false);
  const canManageFamily = session.is_admin && joinOn !== null;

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

  // Only administrators need the current invitation code and join switch.
  // Keep account and safety actions available if this separate lookup fails.
  useEffect(() => {
    if (!session.is_admin || joinOn !== null) return;
    let cancelled = false;
    const context = captureMessageCacheContext(session);
    const current = () => !cancelled && isMessageContextCurrent(context);
    async function loadInvitations() {
      if (!current()) return;
      try {
        const row = await fetchFamilySettings(session);
        if (!current()) return;
        if (!row?.family_code || !row.name || row.id !== session.family_id || typeof row.join_enabled !== "boolean") {
          setFailed(true);
          return;
        }
        if (row.name !== session.family_name || row.family_code !== session.family_code) {
          const next = updateSession({ family_name: row.name, family_code: row.family_code });
          if (!next) return;
          onSessionChange(next);
        }
        setJoinOn(row.join_enabled);
      } catch {
        if (current()) setFailed(true);
      }
    }
    queueMicrotask(() => void loadInvitations());
    return () => { cancelled = true; };
  }, [session, onSessionChange, joinOn, retry]);

  // Member invitations and old bookmarks target content below the identity card.
  const layoutReady = profileReady && (!session.is_admin || canManageFamily || failed);
  useEffect(() => {
    if (!layoutReady) return;
    function revealTarget() {
      const hash = window.location.hash;
      if (hash !== "#settings" && hash !== "#chat-background") return;
      const wallpaper = hash === "#chat-background" ? document.getElementById("chat-background") : null;
      const target = wallpaper?.querySelector("button") ?? document.getElementById("settings-heading");
      // The accessible heading is clipped. Scroll the actual settings group.
      const anchor = wallpaper ? target : document.getElementById("settings");
      anchor?.scrollIntoView({ block: wallpaper ? "center" : "start" });
      target?.focus({ preventScroll: true });
    }
    const frame = requestAnimationFrame(revealTarget);
    window.addEventListener("hashchange", revealTarget);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", revealTarget);
    };
  }, [layoutReady]);

  async function withOwnerAccount(action: string, fn: () => Promise<void>) {
    if (!canManageFamily) {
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

  async function handleChangeAccountPassword() {
    if (!canManageFamily) {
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
      if (next) onSessionChange(next);
      toast.success(t("settingsFamilySaved"));
    });
  }

  async function handleResetCode() {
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
      if (next) onSessionChange(next);
    });
  }

  async function handleCopy(kind: "code" | "invite") {
    if (!canManageFamily) return;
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
    const context = captureMessageCacheContext(session);
    await withOwnerAccount(next ? t("settingsEnableJoin") : t("settingsDisableJoin"), async () => {
      await setJoinEnabledWithAccount(session, next);
      if (!isMessageContextCurrent(context)) return;
      setJoinOn(next);
      toast.success(t(next ? "settingsJoiningOn" : "settingsJoiningOff"));
    });
  }

  async function handleSwitch() {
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

  return (
    <section id="settings" className="relative" aria-labelledby="settings-heading">
      <h2 id="settings-heading" tabIndex={-1} className="sr-only scroll-mt-4">
        {t("settingsTitle")}
      </h2>
      {session.is_admin && (
        <SettingsSection title={t("membersFamilySettings")}>
          {failed ? (
            <div role="alert">
              <p className="text-sm text-slate-600">{t("settingsFamilyLoadFailed")}</p>
              <button type="button" className="btn-secondary mt-3" onClick={() => {
                setFailed(false);
                setRetry((n) => n + 1);
              }}>{t("chatRetry")}</button>
            </div>
          ) : joinOn === null ? (
            <p role="status" className="text-sm text-slate-600">{t("commonLoading")}</p>
          ) : (
            <>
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
                      pressed={showFamilyCode}
                      onClick={() => setShowFamilyCode((visible) => !visible)}
                    >
                      {showFamilyCode ? <EyeOffIcon className="h-5 w-5" aria-hidden="true" /> : <EyeIcon className="h-5 w-5" aria-hidden="true" />}
                    </IconButton>
                  </span>
                }
              />
              {showFamilyCode && <p className="field-hint" role="status">{t("settingsHideCodeNote")}</p>}
              {!joinOn && <p className="warning-note mt-2">{t("membersInviteClosed")}</p>}
              <div className="settings-action-grid">
                <SoftButton disabled={!!busy} onClick={() => void handleCopy("code")}>{t("settingsCopyCode")}</SoftButton>
                <SoftButton disabled={!!busy} onClick={() => void handleCopy("invite")}>{t("settingsCopyInvite")}</SoftButton>
              </div>
              {joinOn && <GuardianInvite key={session.family_code} session={session} disabled={!!busy} />}
            </>
          )}
        </SettingsSection>
      )}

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

      {canManageFamily && (
        <SettingsSection id="admin-actions" title={t("settingsAdminActions")}>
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
              checked={joinOn === true}
              disabled={!!busy}
              onChange={handleToggleJoin}
            />
          </SettingsGroup>
          <p className="mt-3 rounded-[18px] bg-sky-50/90 px-3.5 py-3 text-sm leading-6 text-sky-800 ring-1 ring-sky-100">
            {t("settingsOwnerNote")}
          </p>
        </SettingsSection>
      )}

      <SettingsSection id="privacy-and-safety" title={t("safetyTitle")}>
        <MemberSafetySettings key={session.member_id} session={session} />
      </SettingsSection>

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
    </section>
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
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const headingId = id ? id + "-heading" : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className="section-card mt-3">
      <div className="mb-3">
        <h3 id={headingId} className="text-base font-semibold text-ink">{title}</h3>
        {description && <p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>}
      </div>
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
  return (
    <div className="settings-row min-h-11 !items-center !px-0">
      <span className="settings-row-label flex items-center gap-2 !text-slate-700">
        <KeyIcon className="h-6 w-6 shrink-0" aria-hidden="true" />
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
      className={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition last:border-b-0 active:translate-y-px active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600 disabled:cursor-not-allowed disabled:opacity-50 ${
        danger ? "text-rose-700" : "text-slate-800 hover:bg-brand-50"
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
        <span className="absolute inset-0 rounded-full bg-[#e3e5df] transition peer-checked:bg-brand-500 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-600 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white peer-disabled:opacity-50" />
        <span className="absolute left-1 h-6 w-6 rounded-full bg-white shadow-none transition peer-checked:translate-x-5 peer-disabled:opacity-80" />
      </span>
    </label>
  );
}

function SoftButton({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex min-h-11 min-w-0 items-center justify-center rounded-xl px-4 text-sm font-semibold transition active:translate-y-px active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 disabled:cursor-not-allowed disabled:opacity-50 btn-secondary"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="min-w-0 break-words">{children}</span>
    </button>
  );
}

function IconButton({
  children,
  ariaLabel,
  pressed,
  onClick,
}: {
  children: ReactNode;
  ariaLabel: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-950 transition hover:bg-brand-200 active:translate-y-px active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
      aria-label={ariaLabel}
      title={ariaLabel}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
