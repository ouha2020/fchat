"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { JoinAgeChoice, SafetyNotice } from "@/components/FamilySafety";
import { canJoin, type AgeChoice } from "@/lib/familySafety";
import { FamilyCodeField } from "@/components/ui/AccountFields";
import { EntrySubmit } from "@/components/ui/EntryControls";
import TextField from "@/components/ui/TextField";
import { useLanguage } from "@/components/LanguageProvider";
import RoleSelect from "@/components/RoleSelect";
import {
  getAccountSession,
  rejoinFamilyMemberWithAccount,
  resendExistingFamilyCode,
} from "@/lib/accountClient";
import { clearSession, loadSession, saveSession } from "@/lib/authLocal";
import { isMailRateLimit, useMailCooldown } from "@/lib/useMailCooldown";
import { humanizeError } from "@/lib/errors";
import {
  joinFamily,
  resolveJoinFamilyState,
  validateMember,
} from "@/lib/familyService";
import { savePendingOwnerRejoin } from "@/lib/ownerRejoinPending";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import { familyCodeSchema } from "@/lib/validationClient";
import type { FamilyRole } from "@/types/family";

export type JoinDraft = {
  code: string;
  nickname: string;
  role: FamilyRole | null;
  details: boolean;
  age?: AgeChoice;
};

export default function JoinForm({ draft, onDraftChange, onBusyChange, onOwnerLogin }: {
  draft: JoinDraft;
  onDraftChange: (draft: JoinDraft) => void;
  onBusyChange: (busy: boolean) => void;
  onOwnerLogin: () => void;
}) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const { seconds, start: startCooldown } = useMailCooldown();
  const joining = useRef(false);
  const recovering = useRef(false);
  const { code: familyCode, nickname, role, details, age = "" } = draft;
  const teen = age === "teen";
  const parsed = familyCodeSchema.safeParse(familyCode);
  const validCode = parsed.success && (!teen || parsed.data.length === 12);
  const focusStep = useRef(false);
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
        if (cancelled || joining.current || !isMessageContextCurrent(context)) return;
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

  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    document.getElementById(details ? "nickname" : "code")?.focus();
  }, [details]);

  function editCode() {
    focusStep.current = true;
    setInvalidField(null);
    setError(null);
    setNeedsAdminPassword(false);
    onDraftChange({ ...draft, details: false });
  }

  async function handleRecoverCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (joining.current || recovering.current || seconds > 0 || age !== "adult") return;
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
    onBusyChange(true);
    try {
      await resendExistingFamilyCode(email);
      startCooldown();
      setRecoverNotice(t("joinRecoverSent"));
    } catch (err) {
      if (isMailRateLimit(err)) startCooldown();
      setRecoverError(humanizeError(err, language));
    } finally {
      recovering.current = false;
      setRecoverLoading(false);
      onBusyChange(false);
    }
  }

  function openOwnerLogin() {
    savePendingOwnerRejoin(familyCode, nickname.trim());
    onOwnerLogin();
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (recovering.current || joining.current || !canJoin(age)) return;
    setError(null);

    // Only validate the format here. No family lookup until final submission.
    if (!validCode) {
      setInvalidField("code");
      document.getElementById("code")?.focus();
      return;
    }
    const code = parsed.data;
    if (!details) {
      focusStep.current = true;
      setRecoverOpen(false);
      setInvalidField(null);
      onDraftChange({ ...draft, code, details: true });
      return;
    }

    const name = nickname.trim();
    const missing = !name ? "nickname" : !needsAdminPassword && !role ? "role" : null;
    setInvalidField(missing);
    if (missing) {
      const selector = missing === "role" ? 'input[type="radio"]' : `#${missing}`;
      e.currentTarget.querySelector<HTMLInputElement>(selector)?.focus();
      return;
    }

    joining.current = true;
    setLoading(true);
    onBusyChange(true);
    try {
      if (!teen && needsAdminPassword) {
        const { data } = await getAccountSession();
        if (!data.session) {
          openOwnerLogin();
          return;
        }
        const session = await rejoinFamilyMemberWithAccount(code, name);
        saveSession(session);
        router.replace("/chat");
        return;
      }

      // A guardian invitation is never sent to the shared-code lookup or recovery path.
      const state = teen ? "can_join" : await resolveJoinFamilyState({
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
        age,
      });
      saveSession(session);
      router.replace("/chat");
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : String((err as { message?: string })?.message ?? err);
      if (teen && (message.includes("guardian_code_invalid") || message.includes("nickname_taken"))) {
        editCode();
        setInvalidField("code");
        setError(t("safetyCodeError"));
      } else if (!teen && !needsAdminPassword && message.includes("nickname_taken")) {
        setNeedsAdminPassword(true);
      } else {
        if (message.includes("invalid_family_code")) {
          editCode();
          setInvalidField("code");
        }
        setError(humanizeError(err, language));
      }
    } finally {
      joining.current = false;
      setLoading(false);
      onBusyChange(false);
    }
  }

  const fieldError = invalidField === "nickname" ? t("error_nickname_required") : t("error_invalid_role");

  if (!details) {
    return (
      <>
        <form id="recover-family-code" onSubmit={handleRecoverCode} />
        <form onSubmit={onSubmit} className="entry-form">
          <JoinAgeChoice age={age} disabled={recoverLoading} onChange={(next) => {
            setInvalidField(null);
            setError(null);
            setNeedsAdminPassword(false);
            setRecoverOpen(false);
            setRecoverEmail("");
            setRecoverNotice(null);
            setRecoverError(null);
            onDraftChange({ code: "", nickname: "", role: null, details: false, age: next });
          }} />
          {canJoin(age) && <FamilyCodeField key={age} id="code" label={t(teen ? "safetyCode" : "homeFamilyCode")} value={familyCode}
            enterKeyHint="next" autoComplete="off" placeholder={t(teen ? "safetyCodePlaceholder" : "joinCodeFormat")}
            hint={t(teen ? "safetyCodeHint" : "joinCodeHint")} error={invalidField === "code" ? error ?? t(teen ? "safetyCodeError" : "joinBadCode") : null}
            labelAction={!teen &&
              <button type="button" disabled={recoverLoading}
                aria-expanded={recoverOpen} aria-controls={recoverOpen ? "recover-panel" : undefined}
                className="entry-link" onClick={() => {
                  setRecoverOpen(!recoverOpen);
                  setRecoverError(null);
                  setRecoverNotice(null);
                }}>
                {t("joinForgotCode")}
              </button>
            }
            onBlur={() => {
              if (familyCode && !validCode) setInvalidField("code");
            }}
            onChange={(code) => {
              setError(null);
              setInvalidField(null);
              onDraftChange({ ...draft, code });
            }} />}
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
                  disabled={recoverLoading || loading || seconds > 0}
                >
                  {seconds > 0 ? t("authRetryIn", { seconds }) : recoverLoading ? t("joinRecoverBusy") : t("joinRecoverSend")}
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

          <SafetyNotice />
          <EntrySubmit loading={false} disabled={recoverLoading || !canJoin(age) || !validCode}>
            {t("joinNext")}
          </EntrySubmit>
        </form>
      </>
    );
  }

  return (
    <form onSubmit={onSubmit} aria-busy={loading} className="entry-form">
      <div className="flex flex-wrap items-center gap-x-3 text-sm text-stone-600">
        <span>{t(teen ? "safetyCode" : "homeFamilyCode")}</span>
        <b className="font-mono text-ink" dir="ltr">{teen ? "•••• " + familyCode.slice(-3) : familyCode}</b>
        <button type="button" className="entry-link ml-auto" disabled={loading} onClick={editCode}>
          {t("joinEditCode")}
        </button>
      </div>
      <TextField
        id="nickname"
        label={t("homeNickname")}
        disabled={loading}
        enterKeyHint="done"
        aria-required="true"
        error={invalidField === "nickname" ? fieldError : null}
        placeholder={t(teen ? "safetyNickname" : "homeNicknamePlaceholder")}
        maxLength={20}
        value={nickname}
        onChange={(e) => {
          if (invalidField === "nickname") setInvalidField(null);
          setError(null);
          onDraftChange({ ...draft, nickname: e.target.value });
          setNeedsAdminPassword(false);
        }}
        autoComplete="nickname"
      />

      {needsAdminPassword ? (
        <div className="warning-note" role="status">
          {t("joinExisting")}
          <button type="button" className="entry-link ml-1 underline" disabled={loading} onClick={openOwnerLogin}>
            {t("authGoLogin")}
          </button>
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
            labels={{ father: t("joinFather"), mother: t("joinMother") }}
            disabled={loading}
            errorId={invalidField === "role" ? "join-error" : undefined}
            onChange={(next) => {
              setError(null);
              onDraftChange({ ...draft, role: next });
              if (invalidField === "role") setInvalidField(null);
            }}
          />
          {invalidField === "role" && <p id="join-error" className="field-error-text" role="alert">{fieldError}</p>}
        </div>
      )}

      {error && <div role="alert" className="error-note">{error}</div>}
      <EntrySubmit loading={loading}>
        {loading ? t("homeJoining") : needsAdminPassword ? t("homeRejoin") : t("joinTitle")}
      </EntrySubmit>
    </form>
  );
}
