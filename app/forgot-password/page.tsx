"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { EmailField, useEntryForm } from "@/components/ui/AccountFields";
import PublicInfoLinks from "@/components/PublicInfoLinks";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { resetPasswordEmail } from "@/lib/accountClient";
import { isMailRateLimit, useMailCooldown } from "@/lib/useMailCooldown";
import { humanizeError } from "@/lib/errors";

export default function ForgotPasswordPage() {
  const { language, t } = useLanguage();
  const { seconds, start: startCooldown } = useMailCooldown();
  // A pre-hydration edit can be lost when the controlled input takes over.
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const [email, setEmail] = useState("");
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || pending.current || seconds > 0) return;
    clearIssue();
    setError(null);
    setMessage(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return reject("email", t("error_email_required"));
    pending.current = true;
    setLoading(true);
    try {
      await resetPasswordEmail(cleanEmail);
      startCooldown();
      setMessage(t("authResetEmailSent"));
    } catch (err) {
      if (isMailRateLimit(err)) startCooldown();
      setError(
        err instanceof Error ? humanizeError(err, language) : t("authSendFailed"),
      );
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="app-page-narrow">
      <header className="app-header-stack">
        <Link href="/login" className="back-link">
          {t("authBackLogin")}
        </Link>
        <h1 className="page-title">{t("authForgotTitle")}</h1>
        <p className="page-subtitle">
          {t("authForgotSubtitle")}
        </p>
      </header>

      <EnvWarning />

      <form onSubmit={onSubmit} aria-busy={!ready || loading} onInput={() => { clearIssue(); setError(null); }} className="section-card flex flex-col gap-4">
        <EmailField id="email" label={t("authEmailLabel")} enterKeyHint="go"
          value={email} disabled={!ready || loading} error={fieldError("email")} onChange={(value) => {
            setEmail(value); setMessage(null);
          }} />

        {message ? (
          <div className="success-note" role="status">
            {message}
          </div>
        ) : null}
        {error ? (
          <div className="error-note" role="alert">
            {error}
          </div>
        ) : null}
        <button type="submit" className="btn-primary" disabled={!ready || loading || seconds > 0}>
          {seconds > 0 ? t("authRetryIn", { seconds }) : loading ? t("authSendResetBusy") : message ? t("accountSendAgain") : t("authSendResetButton")}
        </button>
      </form>
      <PublicInfoLinks />
    </div>
  );
}
