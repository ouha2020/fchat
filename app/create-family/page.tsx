"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import FamilySetupStep from "@/components/ui/FamilySetupStep";
import { advanceEntryField, FamilyCodeField, useEntryForm } from "@/components/ui/AccountFields";
import { AdultConsent } from "@/components/FamilySafety";
import { FAMILY_SAFETY_POLICY } from "@/lib/familySafety";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import TextField from "@/components/ui/TextField";
import RoleSelect from "@/components/RoleSelect";
import { createFamilyWithVerifiedCode, ensureFamilyCode } from "@/lib/accountClient";
import { saveSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";
import type { FamilyRole } from "@/types/family";

export default function CreateFamilyPage() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [accepted, setAccepted] = useState(false);
  const [needsConsent, setNeedsConsent] = useState(true);
  const [familyCode, setFamilyCode] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [nickname, setNickname] = useState("");
  const [role, setRole] = useState<FamilyRole | null>(null);
  const [retry, setRetry] = useState(0);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function run() {
      try {
        const { data } = await getSupabaseAuth().auth.getSession();
        if (cancelled) return;
        if (!data.session) {
          router.replace("/login");
          return;
        }

        setNeedsConsent(data.session.user.app_metadata?.adult_consent !== FAMILY_SAFETY_POLICY);
        const status = await ensureFamilyCode(false);
        if (cancelled) return;

        if (status.status === "has_family" && status.session) {
          saveSession(status.session);
          router.replace("/chat");
          return;
        }

        if (status.status !== "verified") {
          router.replace(`/verify-family-code?status=${status.status}`);
          return;
        }
      } catch {
        if (!cancelled) setCheckFailed(true);
      } finally {
        if (!cancelled) setChecking(false);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [router, retry]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (checking || checkFailed || pending.current) return;
    clearIssue();
    setError(null);

    if (!familyCode.trim()) return reject("family-code", t("authFamilyCodeFromEmailRequired"));
    if (!familyName.trim()) return reject("family-name", t("error_family_name_required"));
    if (!nickname.trim()) return reject("nickname", t("error_nickname_required"));
    if (!role) {
      reject("role", t("error_invalid_role"));
      document.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
      return;
    }

    if (needsConsent && !accepted) return reject("adult-consent", t("safetyOwnerRequired"));

    pending.current = true;
    setLoading(true);
    try {
      const session = await createFamilyWithVerifiedCode({
        familyCode: familyCode.trim().toUpperCase(),
        familyName: familyName.trim(),
        nickname: nickname.trim(),
        role,
        adultConsent: accepted ? FAMILY_SAFETY_POLICY : undefined,
      });
      saveSession(session);
      router.replace("/chat");
    } catch (err) {
      setError(
        err instanceof Error ? humanizeError(err, language) : t("authCreateFailed"),
      );
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="app-page-narrow">
      <header className="app-header-stack">
        <Link href="/verify-family-code" className="back-link">
          {t("authBackVerify")}
        </Link>
        <FamilySetupStep step={3} />
        <h1 className="page-title">{t("authCreateTitle")}</h1>
        <p className="page-subtitle">
          {t("authCreateSubtitle")}
        </p>
      </header>

      <EnvWarning />

      {checkFailed && (
        <div className="error-note mb-3" role="alert">
          {t("accountFamilyCheckFailed")}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => {
              setChecking(true);
              setCheckFailed(false);
              setRetry((value) => value + 1);
            }}>{t("chatRetry")}</button>
            <Link href="/login" className="btn-ghost">{t("authBackLogin")}</Link>
          </div>
        </div>
      )}
      <form hidden={checkFailed} onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={checking || loading} onInput={() => { clearIssue(); setError(null); }} className={checkFailed ? "hidden" : "section-card flex flex-col gap-4"}>
        {checking ? (
          <div role="status" className="text-sm text-slate-600">{t("authCheckingEligibility")}</div>
        ) : null}

        <FamilyCodeField id="family-code" label={t("authFamilyCodeLabel")} autoComplete="one-time-code"
          value={familyCode} onChange={setFamilyCode} error={fieldError("family-code")}
          enterKeyHint="next" disabled={loading || checking} />
        <TextField id="family-name" label={t("authFamilyNameLabel")} placeholder={t("authFamilyNamePlaceholder")}
          maxLength={30} value={familyName} onChange={(e) => setFamilyName(e.target.value)}
          disabled={loading || checking} error={fieldError("family-name")} autoComplete="off" aria-required="true" enterKeyHint="next" />
        <TextField id="nickname" label={t("authCreatorNicknameLabel")} placeholder={t("authNicknamePlaceholder")}
          maxLength={20} value={nickname} onChange={(e) => setNickname(e.target.value)}
          disabled={loading || checking} error={fieldError("nickname")} autoComplete="nickname" aria-required="true" enterKeyHint="done" />
        <div>
          <span className="label">{t("authCreatorRoleLabel")}</span>
          <RoleSelect value={role} onChange={(value) => { clearIssue(); setRole(value); }}
            disabled={loading || checking} errorId={fieldError("role") ? "role-error" : undefined} />
          {fieldError("role") && <p className="field-error-text" id="role-error" role="alert">{fieldError("role")}</p>}
        </div>

        <div className="info-note">
          {t("authAdminNote")}
        </div>

        {needsConsent && !checking && <AdultConsent accepted={accepted} onChange={setAccepted} disabled={loading} error={fieldError("adult-consent")} />}

        {error ? (
          <div role="alert" className="error-note">
            {error}
          </div>
        ) : null}

        <button type="submit" className="btn-primary" disabled={loading || checking}>
          {loading ? t("authCreateBusy") : t("authCreateButton")}
        </button>
      </form>
    </div>
  );
}
