"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import FamilySetupStep from "@/components/ui/FamilySetupStep";
import { FamilyCodeField, useEntryForm } from "@/components/ui/AccountFields";
import EnvWarning from "@/components/EnvWarning";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { ensureFamilyCode, verifyFamilyCode } from "@/lib/accountClient";
import { saveSession } from "@/lib/authLocal";
import { isMailRateLimit, useMailCooldown } from "@/lib/useMailCooldown";
import { humanizeError } from "@/lib/errors";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";

export default function VerifyFamilyCodePage() {
  const router = useRouter();
  const toast = useToast();
  const { language, t } = useLanguage();
  const { seconds, start: startCooldown } = useMailCooldown();
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [familyCode, setFamilyCode] = useState("");
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [resending, setResending] = useState(false);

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
        const status = await ensureFamilyCode(false);
        if (cancelled) return;
        if (status.status === "has_family" && status.session) {
          saveSession(status.session);
          router.replace("/chat");
          return;
        }
        if (status.status === "verified") {
          setVerified(true);
          setNotice(t("authCodeVerifiedNotice"));
          return;
        }
        if (status.status === "expired") {
          setError(t("error_family_code_expired"));
          return;
        }
        if (status.status === "sent" || (status.status === "pending" && new URLSearchParams(window.location.search).get("sent") === "1")) {
          startCooldown();
        }
        setNotice(t("authCodeSentNotice"));
      } catch (err) {
        if (cancelled) return;
        if (isMailRateLimit(err)) startCooldown();
        setError(humanizeError(err, language));
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [language, router, startCooldown, t]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (checking || pending.current) return;
    clearIssue();
    setError(null);
    if (!familyCode.trim()) {
      reject("family-code", t("authFamilyCodeRequired"));
      return;
    }
    setNotice(null);
    pending.current = true;
    setLoading(true);
    try {
      await verifyFamilyCode(familyCode);
      toast.success(t("authCodeVerifySuccess"));
      router.replace("/create-family");
    } catch (err) {
      setError(humanizeError(err, language));
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  async function handleResend() {
    if (checking || pending.current || seconds > 0) return;
    clearIssue();
    setNotice(null);
    setResending(true);
    setError(null);
    pending.current = true;
    setLoading(true);
    try {
      const result = await ensureFamilyCode(true);
      if (result.status === "has_family" && result.session) {
        saveSession(result.session);
        router.replace("/chat");
        return;
      }
      startCooldown();
      const alreadyVerified = result.status === "verified";
      setVerified(alreadyVerified);
      setNotice(t(alreadyVerified ? "authCodeVerifiedNotice" : "authCodeResent"));
    } catch (err) {
      if (isMailRateLimit(err)) startCooldown();
      setError(humanizeError(err, language));
    } finally {
      pending.current = false;
      setResending(false);
      setLoading(false);
    }
  }

  return (
    <div className="app-page-narrow">
      <header className="app-header-stack">
        <Link href="/" className="back-link">
          {t("authBackHome")}
        </Link>
        <FamilySetupStep step={2} />
        <h1 className="page-title">{t("authVerifyTitle")}</h1>
        <p className="page-subtitle">
          {t("authVerifySubtitle")}
        </p>
      </header>

      <EnvWarning />

      <form onSubmit={onSubmit} aria-busy={checking || loading} onInput={() => { clearIssue(); setError(null); }} className="section-card flex flex-col gap-4">
        {checking ? (
          <div role="status" className="text-sm text-slate-600">{t("authCheckingAccount")}</div>
        ) : null}

        {verified && (
          <Link href="/create-family" className="btn-primary">{t("accountContinue")}</Link>
        )}
        {!verified && <FamilyCodeField id="family-code" label={t("authFamilyCodeLabel")} autoComplete="one-time-code"
          value={familyCode} onChange={setFamilyCode} error={fieldError("family-code")}
          enterKeyHint="go" disabled={loading || checking} />}
        {notice ? <div className="info-note" role="status">{notice}</div> : null}
        {error ? (
          <div role="alert" className="error-note">
            {error}
          </div>
        ) : null}

        {!verified && <button type="submit" className="btn-primary" disabled={loading || checking}>
          {loading && !resending ? t("authVerifyBusy") : t("authVerifyButton")}
        </button>}
        <button
          type="button"
          className="btn-secondary"
          disabled={loading || checking || seconds > 0}
          onClick={handleResend}
        >
          {seconds > 0 ? t("authRetryIn", { seconds }) : resending ? t("authSendResetBusy") : t("authResendButton")}
        </button>
      </form>
    </div>
  );
}
