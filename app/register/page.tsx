"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { advanceEntryField, EmailField, PasswordField, useEntryForm } from "@/components/ui/AccountFields";
import FamilySetupStep from "@/components/ui/FamilySetupStep";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { registerAccount, signInAccount } from "@/lib/accountClient";
import { humanizeError } from "@/lib/errors";

export default function RegisterPage() {
  const router = useRouter();
  const { language, t } = useLanguage();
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

    pending.current = true;
    setLoading(true);
    try {
      await registerAccount(cleanEmail, password);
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
    <div className="app-page-narrow">
      <header className="app-header-stack">
        <Link href="/" className="back-link">
          {t("authBackHome")}
        </Link>
        <FamilySetupStep step={1} />
        <h1 className="page-title">{t("authRegisterTitle")}</h1>
        <p className="page-subtitle">
          {t("authRegisterSubtitle")}
        </p>
        <Link href="/join" className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-brand-600">
          {t("registerJoinLink")}
        </Link>
      </header>

      <EnvWarning />

      <form onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={loading} onInput={() => { clearIssue(); setError(null); }} className="section-card flex flex-col gap-4">
        <EmailField id="email" label={t("authEmailLabel")} enterKeyHint="next"
          value={email} disabled={loading} error={fieldError("email")} onChange={(value) => {
            setEmail(value); setRegisteredEmail(false);
          }} />
        <PasswordField id="password" label={t("authPasswordLabel")}
          value={password} onChange={setPassword} error={fieldError("password")}
          disabled={loading} showHint enterKeyHint="next" />
        <PasswordField id="confirm-password" label={t("authConfirmPasswordLabel")}
          value={confirmPassword} onChange={setConfirmPassword} error={fieldError("confirm-password")}
          disabled={loading} enterKeyHint="go" />

        {error ? (
          <div role="alert" className="error-note">
            {error}
          </div>
        ) : null}

        {registeredEmail ? (
          <div className="grid grid-cols-2 gap-3">
            <Link className="btn-primary" href="/login">{t("authGoLogin")}</Link>
            <Link className="btn-secondary" href="/forgot-password">
              {t("authForgotLink")}
            </Link>
          </div>
        ) : null}

        <button type="submit" className="btn-primary" disabled={loading}>
          {loading ? t("authRegisterBusy") : t("authRegisterButton")}
        </button>
      </form>

      {!registeredEmail && <div className="mt-3 text-center text-sm text-slate-600">
        {t("authHaveAccount")}
        <Link className="ml-1 inline-flex min-h-11 items-center text-brand-700 hover:underline" href="/login">
          {t("authLoginDirect")}
        </Link>
      </div>}
    </div>
  );
}
