"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { advanceEntryField, EmailField, PasswordField, useEntryForm } from "@/components/ui/AccountFields";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import {
  ensureFamilyCode,
  rejoinFamilyMemberWithAccount,
  signInAccount,
} from "@/lib/accountClient";
import { saveSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import {
  clearPendingOwnerRejoin,
  loadPendingOwnerRejoin,
} from "@/lib/ownerRejoinPending";

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();
  const { language, t } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [entryNotice, setEntryNotice] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("next") === "owner-rejoin" && loadPendingOwnerRejoin()) {
      setEntryNotice("accountOwnerLogin");
    } else if (params.get("reset") === "1") {
      setEntryNotice("settingsAccountPasswordChanged");
    }
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending.current) return;
    clearIssue();
    setError(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return reject("email", t("error_email_required"));
    if (!password) return reject("password", t("error_password_required"));
    pending.current = true;
    setLoading(true);
    try {
      await signInAccount(cleanEmail, password);
      const next = new URLSearchParams(window.location.search).get("next");
      if (next === "owner-rejoin") {
        const pending = loadPendingOwnerRejoin();
        if (pending) {
          const session = await rejoinFamilyMemberWithAccount(
            pending.familyCode,
            pending.nickname,
          );
          clearPendingOwnerRejoin();
          saveSession(session);
          toast.info(t("authRejoinRestored", { nickname: pending.nickname }));
          router.replace("/chat");
          return;
        }
      }
      const result = await ensureFamilyCode(false);
      if (result.status === "has_family" && result.session) {
        saveSession(result.session);
        toast.info(t("error_account_already_has_family"));
        router.replace("/chat");
        return;
      }
      if (result.status === "verified") {
        router.replace("/create-family");
        return;
      }
      router.replace(`/verify-family-code?status=${result.status}`);
    } catch (err) {
      setError(
        err instanceof Error
          ? humanizeError(err, language)
          : t("authLoginFailed"),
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
        <h1 className="page-title">{t("authLoginTitle")}</h1>
        <p className="page-subtitle">
          {t("authLoginSubtitle")}
        </p>
      </header>

      <EnvWarning />

      {entryNotice && <p className="info-note mb-3" role="status">{t(entryNotice)}</p>}
      <form onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={loading} onInput={() => { clearIssue(); setError(null); }} className="section-card flex flex-col gap-4">
        <EmailField id="email" label={t("authEmailLabel")} enterKeyHint="next"
          value={email} disabled={loading} error={fieldError("email")} onChange={(value) => {
            setEmail(value);
          }} />
        <PasswordField id="password" label={t("authPasswordLabel")}
          value={password} onChange={setPassword} error={fieldError("password")}
          disabled={loading} current enterKeyHint="go" />

        {error ? (
          <div className="error-note" role="alert">
            {error}
          </div>
        ) : null}

        <button type="submit" className="btn-primary" disabled={loading}>
          {loading ? t("authLoginBusy") : t("authLoginButton")}
        </button>
      </form>

      <nav className="mt-3 flex flex-wrap justify-center gap-x-2 text-sm">
        <Link className="btn-ghost" href="/register">{t("authRegisterLink")}</Link>
        <Link className="btn-ghost" href="/forgot-password">{t("authForgotLink")}</Link>
        <Link className="btn-secondary w-full" href="/join">{t("accountJoinMember")}</Link>
      </nav>
    </div>
  );
}
