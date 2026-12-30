"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { advanceEntryField, PasswordField, useEntryForm } from "@/components/ui/AccountFields";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { updatePasswordWithAuth } from "@/lib/accountClient";
import { humanizeError } from "@/lib/errors";
import { createRecoveryAuth } from "@/lib/supabaseAuthClient";

type LinkState = "checking" | "ready" | "invalid";

export default function ResetPasswordPage() {
  const router = useRouter();
  const { language, t } = useLanguage();
  const [linkState, setLinkState] = useState<LinkState>("checking");
  const recovery = useRef<ReturnType<typeof createRecoveryAuth> | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const auth = recovery.current ??= createRecoveryAuth();
      const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
        // INITIAL_SESSION can arrive just before PASSWORD_RECOVERY.
        if (event === "PASSWORD_RECOVERY" && session) {
          setLinkState("ready");
        } else if (event === "INITIAL_SESSION" && !session) {
          setLinkState("invalid");
        }
      });
      return () => subscription.unsubscribe();
    } catch {
      setLinkState("invalid");
    }
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending.current || linkState !== "ready" || !recovery.current) return;
    clearIssue();
    setError(null);
    if (password.length < 8) return reject("password", t("error_password_too_short"));
    if (password !== confirmPassword) return reject("confirm-password", t("authPasswordMismatch"));
    pending.current = true;
    setLoading(true);
    try {
      await updatePasswordWithAuth(recovery.current, password);
      recovery.current = null;
      setPassword("");
      setConfirmPassword("");
      router.replace("/login?reset=1");
    } catch (err) {
      setError(
        err instanceof Error ? humanizeError(err, language) : t("authUpdateFailed"),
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
        <h1 className="page-title">{t("authResetTitle")}</h1>
        <p className="page-subtitle">
          {t("authResetSubtitle")}
        </p>
      </header>

      <EnvWarning />

      {linkState === "invalid" ? (
        <div className="section-card" role="alert">
          <h2 className="text-base font-semibold text-slate-900">
            {t("authLinkInvalidTitle")}
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            {t("authLinkInvalidBody")}
          </p>
          <Link href="/forgot-password" className="btn-primary mt-4 w-full">
            {t("accountRetryLink")}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={loading} onInput={() => { clearIssue(); setError(null); }} className="section-card flex flex-col gap-4">
          <PasswordField id="password" label={t("authNewPasswordLabel")}
            value={password} onChange={setPassword} error={fieldError("password")}
            disabled={loading || linkState === "checking"} showHint enterKeyHint="next" />
          <PasswordField id="confirm-password" label={t("authConfirmNewPasswordLabel")}
            value={confirmPassword} onChange={setConfirmPassword} error={fieldError("confirm-password")}
            disabled={loading || linkState === "checking"} enterKeyHint="go" />

          {error ? (
            <div className="error-note" role="alert">
              {error}
            </div>
          ) : null}
          <button
            type="submit"
            className="btn-primary"
            disabled={loading || linkState === "checking"}
          >
            {loading
              ? t("authUpdatePasswordBusy")
              : linkState === "checking"
                ? t("authCheckingLink")
                : t("authUpdatePasswordButton")}
          </button>
        </form>
      )}
    </div>
  );
}
