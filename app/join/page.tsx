"use client";

import { ChevronDownIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { advanceEntryField, FamilyCodeField } from "@/components/ui/AccountFields";
import { EntryHeader, EntrySubmit } from "@/components/ui/EntryControls";
import TextField from "@/components/ui/TextField";
import { useEffect, useRef, useState } from "react";

import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import RoleSelect from "@/components/RoleSelect";
import {
  rejoinFamilyMemberWithAccount,
  resendExistingFamilyCode,
} from "@/lib/accountClient";
import { clearSession, loadSession, saveSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import {
  joinFamily,
  resolveJoinFamilyState,
  validateMember,
} from "@/lib/familyService";
import { savePendingOwnerRejoin } from "@/lib/ownerRejoinPending";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";
import type { FamilyRole } from "@/types/family";

export default function JoinPage() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const joining = useRef(false);
  const recovering = useRef(false);
  const [familyCode, setFamilyCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [role, setRole] = useState<FamilyRole | null>(null);
  const [needsAdminPassword, setNeedsAdminPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [invalidField, setInvalidField] = useState<"code" | "nickname" | "role" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoverLoading, setRecoverLoading] = useState(false);
  const [recoverNotice, setRecoverNotice] = useState<string | null>(null);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function run() {
      const local = loadSession();
      if (!local || !isSupabaseConfigured()) return;
      const context = captureMessageCacheContext(local);
      try {
        const session = await validateMember(local.member_id, local.member_token);
        if (cancelled || !isMessageContextCurrent(context)) return;
        if (session) {
          saveSession(session);
          router.replace("/chat");
        } else {
          clearSession();
        }
      } catch {
        // A temporary network failure does not revoke the stored membership.
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (recoverOpen) document.getElementById("recover-email")?.focus();
  }, [recoverOpen]);

  async function handleRecoverCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (joining.current || recovering.current) return;
    setRecoverError(null);
    setRecoverNotice(null);
    const email = recoverEmail.trim().toLowerCase();
    if (!email) {
      setRecoverError(t("joinRecoverEmailRequired"));
      document.getElementById("recover-email")?.focus();
      return;
    }
    recovering.current = true;
    setRecoverLoading(true);
    try {
      await resendExistingFamilyCode(email);
      setRecoverNotice(t("joinRecoverSent"));
    } catch (err) {
      setRecoverError(humanizeError(err, language));
    } finally {
      recovering.current = false;
      setRecoverLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (recovering.current || joining.current) return;
    setError(null);

    const code = familyCode.trim().toUpperCase();
    const name = nickname.trim();
    const missing = !code ? "code" : !name ? "nickname" : !needsAdminPassword && !role ? "role" : null;
    setInvalidField(missing);
    if (missing) {
      const selector = missing === "role" ? 'input[type="radio"]' : `#${missing}`;
      e.currentTarget.querySelector<HTMLInputElement>(selector)?.focus();
      return;
    }

    joining.current = true;
    setLoading(true);
    try {
      if (needsAdminPassword) {
        const { data } = await getSupabaseAuth().auth.getSession();
        if (!data.session) {
          savePendingOwnerRejoin(code, name);
          router.push("/login?next=owner-rejoin");
          return;
        }
        const session = await rejoinFamilyMemberWithAccount(code, name);
        saveSession(session);
        router.replace("/chat");
        return;
      }

      const state = await resolveJoinFamilyState({
        familyCode: code,
        nickname: name,
      });

      if (state === "rejoin_required") {
        setNeedsAdminPassword(true);
        return;
      }
      if (state !== "can_join") {
        throw new Error(state);
      }

      const session = await joinFamily({
        familyCode: code,
        nickname: name,
        role: role!,
      });
      saveSession(session);
      router.replace("/chat");
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : String((err as { message?: string })?.message ?? err);
      if (!needsAdminPassword && message.includes("nickname_taken")) {
        setNeedsAdminPassword(true);
      } else {
        setError(humanizeError(err, language));
      }
    } finally {
      joining.current = false;
      setLoading(false);
    }
  }

  const fieldError = invalidField === "code"
    ? t("error_family_code_required")
    : invalidField === "nickname" ? t("error_nickname_required") : t("error_invalid_role");
  return (
    <main className="app-page-narrow entry-page">
      <EntryHeader title={t("joinTitle")} subtitle={t("joinSubtitle")} />

      <EnvWarning />

      <form id="recover-family-code" onSubmit={handleRecoverCode} />
      <form onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={loading} className="entry-form">
        <FamilyCodeField id="code" label={t("homeFamilyCode")} value={familyCode} disabled={loading}
          enterKeyHint="next" autoComplete="off" error={invalidField === "code" ? fieldError : null}
          labelAction={
            <button
              type="button"
              disabled={loading || recoverLoading}
              aria-expanded={recoverOpen}
              aria-controls={recoverOpen ? "recover-panel" : undefined}
              className="entry-link group"
              onClick={() => {
                setRecoverOpen((open) => !open);
                setRecoverError(null);
                setRecoverNotice(null);
              }}
            >
              {t("joinForgotCode")}
              <ChevronDownIcon className="h-4 w-4 shrink-0 group-aria-expanded:rotate-180" aria-hidden="true" />
            </button>
          }
          onChange={(value) => {
            setError(null);
            if (invalidField === "code") setInvalidField(null);
            setFamilyCode(value);
            setNeedsAdminPassword(false);
          }} />

        {recoverOpen ? (
          <div id="recover-panel" role="region" aria-label={t("joinForgotCode")} className="section-card -mt-2">
            <label className="label" htmlFor="recover-email">
              {t("joinCreatorEmail")}
            </label>
            <div className="flex flex-col gap-3">
              <input
                id="recover-email"
                form="recover-family-code"
                disabled={recoverLoading || loading}
                autoCapitalize="none" autoCorrect="off" spellCheck={false}
                enterKeyHint="go" inputMode="email" aria-required="true"
                aria-invalid={Boolean(recoverError)}
                aria-describedby={recoverError ? "recover-error" : "recover-hint"}
                className={recoverError ? "field field-error" : "field"}
                type="email"
                value={recoverEmail}
                onChange={(e) => {
                  setRecoverEmail(e.target.value);
                  setRecoverError(null);
                  setRecoverNotice(null);
                }}
                autoComplete="email"
                placeholder="name@example.com"
              />
              <button
                type="submit" form="recover-family-code"
                className="btn-secondary btn-lg"
                aria-busy={recoverLoading}
                disabled={recoverLoading || loading}
              >
                {recoverLoading ? t("joinRecoverBusy") : t("joinRecoverSend")}
              </button>
            </div>
            <p id="recover-hint" className="field-hint">
              {t("joinRecoverHint")}
            </p>
            {recoverNotice ? (
              <div role="status" className="info-note mt-2">
                {recoverNotice}
                <button type="button" className="btn-ghost mt-1" onClick={() => {
                  setRecoverOpen(false);
                  document.getElementById("code")?.focus();
                }}>{t("authFamilyCodeLabel")}</button>
              </div>
            ) : null}
            {recoverError ? (
              <div role="alert" id="recover-error" className="mt-2 error-note">
                {recoverError}
              </div>
            ) : null}
          </div>
        ) : null}

        <TextField
          id="nickname"
          label={t("homeNickname")}
          disabled={loading}
          enterKeyHint="done"
          aria-required="true"
          error={invalidField === "nickname" ? fieldError : null}
          placeholder={t("homeNicknamePlaceholder")}
          maxLength={20}
          value={nickname}
          onChange={(e) => {
            if (invalidField === "nickname") setInvalidField(null);
            setError(null);
            setNickname(e.target.value);
            setNeedsAdminPassword(false);
          }}
          autoComplete="nickname"
        />

        {needsAdminPassword ? (
          <div className="warning-note" role="status">
            {t("joinExisting")}
            <Link
              className="ml-1 inline-flex min-h-11 items-center font-semibold text-brand-800 underline"
              href="/login?next=owner-rejoin"
              onClick={() => {
                savePendingOwnerRejoin(
                  familyCode.trim().toUpperCase(),
                  nickname.trim(),
                );
              }}
            >
              {t("authGoLogin")}
            </Link>
            <button type="button" className="btn-ghost" disabled={loading} onClick={() => {
              setNeedsAdminPassword(false);
              setError(null);
              const field = document.getElementById("nickname") as HTMLInputElement | null;
              field?.focus();
              field?.select();
            }}>{t("accountChangeName")}</button>
          </div>
        ) : (
          <div>
            <span className="label">{t("joinRoleLabel")}</span>
            <RoleSelect
              value={role}
              disabled={loading}
              errorId={invalidField === "role" ? "join-error" : undefined}
              onChange={(next) => {
                setError(null);
                setRole(next);
                if (invalidField === "role") setInvalidField(null);
              }}
            />
            {invalidField === "role" && <p id="join-error" className="field-error-text" role="alert">{fieldError}</p>}
          </div>
        )}

        {error ? (
          <div role="alert" className="error-note">
            {error}
          </div>
        ) : null}

        <EntrySubmit loading={loading} disabled={recoverLoading}>
          {loading
            ? t("homeJoining")
            : needsAdminPassword
              ? t("homeRejoin")
              : t("joinChatButton")}
        </EntrySubmit>
      </form>
    </main>
  );
}
