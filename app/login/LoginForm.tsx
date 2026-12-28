"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { advanceEntryField, EmailField, PasswordField, useEntryForm } from "@/components/ui/AccountFields";
import { EntrySubmit } from "@/components/ui/EntryControls";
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

export default function LoginForm({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { language, t } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { pending, reject, fieldError, clearIssue } = useEntryForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [entryNotice, setEntryNotice] = useState<"accountOwnerLogin" | "settingsAccountPasswordChanged" | null>(null);

  useEffect(() => {
    if (params.get("next") === "owner-rejoin" && loadPendingOwnerRejoin()) {
      setEntryNotice("accountOwnerLogin");
    } else if (params.get("reset") === "1") {
      setEntryNotice("settingsAccountPasswordChanged");
    } else {
      setEntryNotice(null);
    }
  }, [params]);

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
    onBusyChange(true);
    try {
      await signInAccount(cleanEmail, password);
      if (params.get("next") === "owner-rejoin") {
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
      onBusyChange(false);
    }
  }

  return (
    <form onSubmit={onSubmit} onKeyDown={advanceEntryField} aria-busy={loading}
      onInput={() => { clearIssue(); setError(null); }} className="entry-form">
      {entryNotice && <p className="info-note" role="status">{t(entryNotice)}</p>}
      <EmailField id="email" label={t("authEmailLabel")} enterKeyHint="next"
        value={email} disabled={loading} error={fieldError("email")} onChange={setEmail} />
      <PasswordField id="password" label={t("authPasswordLabel")}
        placeholder={t("entryPasswordPlaceholder")}
        labelAction={<Link href="/forgot-password" prefetch={false} className="entry-link">
          {t("entryForgotPassword")}
        </Link>}
        value={password} onChange={setPassword} error={fieldError("password")}
        disabled={loading} current enterKeyHint="go" />
      {error && <div className="error-note" role="alert">{error}</div>}
      <EntrySubmit loading={loading}>
        {loading ? t("authLoginBusy") : t("authLoginButton")}
      </EntrySubmit>
    </form>
  );
}
