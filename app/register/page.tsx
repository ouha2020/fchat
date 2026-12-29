"use client";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { advanceEntryField, EmailField, PasswordField, useEntryForm } from "@/components/ui/AccountFields";
import { EntryHeader, EntrySubmit } from "@/components/ui/EntryControls";
import { AdultConsent } from "@/components/FamilySafety";
import { FAMILY_SAFETY_POLICY } from "@/lib/familySafety";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { registerAccount, signInAccount } from "@/lib/accountClient";
import { humanizeError } from "@/lib/errors";

export default function RegisterPage() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const [accepted, setAccepted] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending.current) return;
    clearIssue();
    setError(null);
    setRegisteredEmail(false);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return reject("email", t("error_email_required"));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return reject("email", t("error_invalid_email"));
    }
    if (!password) return reject("password", t("error_password_required"));
    if (password.length < 8) return reject("password", t("error_password_too_short"));
    if (password !== confirmPassword) return reject("confirm-password", t("authPasswordMismatch"));

    if (!accepted) return reject("adult-consent", t("safetyOwnerRequired"));

    pending.current = true;
    setLoading(true);
    try {
      await registerAccount(cleanEmail, password, FAMILY_SAFETY_POLICY);
      await signInAccount(cleanEmail, password);
      router.replace("/verify-family-code?sent=1");
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "email_registered") setRegisteredEmail(true);
      setError(
        err instanceof Error
          ? humanizeError(err, language)
          : t("authRegisterFailed"),
      );
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return (
    <main className="app-page-narrow entry-page register-page">
      <EntryHeader title={t("authRegisterTitle")} subtitle={t("authRegisterSubtitle")} step={1}>
        <Link href="/join" className="entry-link">
          <span>{t("registerJoinLink")}</span>
          <ChevronRightIcon aria-hidden="true" strokeWidth={2} className="h-4 w-4 shrink-0" />
        </Link>
      </EntryHeader>

      <EnvWarning />

      <form onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={loading}
        onInput={() => { clearIssue(); setError(null); }} className="entry-form">
        <EmailField id="email" label={t("authEmailLabel")} enterKeyHint="next"
          value={email} disabled={loading} error={fieldError("email")} onChange={(value) => {
            setEmail(value); setRegisteredEmail(false);
          }} />
        <PasswordField id="password" label={t("authPasswordLabel")}
          value={password} onChange={setPassword} error={fieldError("password")}
          disabled={loading} showHint="inline" enterKeyHint="next" />
        <PasswordField id="confirm-password" label={t("authConfirmPasswordLabel")}
          value={confirmPassword} onChange={setConfirmPassword} error={fieldError("confirm-password")}
          disabled={loading} enterKeyHint="go" />

        <AdultConsent accepted={accepted} onChange={setAccepted} disabled={loading} error={fieldError("adult-consent")} />

        {error ? (
          <div role="alert" className="error-note">
            {error}
          </div>
        ) : null}

        {registeredEmail ? (
          <div className="flex flex-wrap items-center justify-center gap-x-5">
            <Link className="entry-link" href="/login">{t("authGoLogin")}</Link>
            <Link className="entry-link" href="/forgot-password">
              {t("authForgotLink")}
            </Link>
          </div>
        ) : null}

        <EntrySubmit loading={loading}>
          {loading ? t("authRegisterBusy") : t("authRegisterButton")}
        </EntrySubmit>
      </form>

      {!registeredEmail && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 text-sm text-stone-600">
          <span>{t("authHaveAccount")}</span>
          <Link className="entry-link" href="/login">{t("authLoginDirect")}</Link>
        </div>
      )}
    </main>
  );
}
