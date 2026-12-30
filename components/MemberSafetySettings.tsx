"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useDialog } from "@/components/Dialog";
import { SafetyNotice } from "@/components/FamilySafety";
import { useLanguage } from "@/components/LanguageProvider";
import PublicInfoLinks from "@/components/PublicInfoLinks";
import TextField from "@/components/ui/TextField";
import { clearSession, type LocalSession } from "@/lib/authLocal";
import { humanizeError } from "@/lib/errors";
import { guardianInvite, memberPrivacy } from "@/lib/memberPrivacy";
import { captureMessageCacheContext, isMessageContextCurrent, watchMessageContext } from "@/lib/messageCacheLifecycle";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";

export function GuardianInvite({ session, disabled }: { session: LocalSession; disabled: boolean }) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [nickname, setNickname] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const version = useRef(0);

  function close() {
    version.current++;
    setOpen(false);
    setNickname("");
    setConfirmed(false);
    setCode(null);
    setError("");
    setNotice("");
  }

  useEffect(() => {
    if (!open) return;
    const stop = watchMessageContext(captureMessageCacheContext(session), close);
    const hide = () => { if (document.hidden) close(); };
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", hide);
    return () => {
      stop();
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [open, session]);

  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(close, 15 * 60_000);
    return () => clearTimeout(timer);
  }, [code]);

  async function change(cancel: boolean) {
    if (pending.current || disabled || (!cancel && (!confirmed || !nickname.trim()))) return;
    const context = captureMessageCacheContext(session);
    const request = ++version.current;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await guardianInvite(session, cancel ? null : nickname.trim());
      if (request !== version.current || !isMessageContextCurrent(context)) return;
      setConfirmed(false);
      setCode(next);
      setNotice(next ? "safetyIssued" : "safetyCancelled");
      if (!next) setNickname("");
    } catch (err) {
      if (request === version.current && isMessageContextCurrent(context)) setError(err instanceof Error && err.message === "owner_required" ? t("authNeedOwnerLogin") : humanizeError(err, language));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 min-w-0 rounded-2xl border border-stone-200 bg-white px-4 py-1 text-sm">
      <button className="flex min-h-11 w-full items-center justify-between gap-3 text-left font-semibold text-brand-800"
        type="button" aria-expanded={open} disabled={disabled} onClick={() => open ? close() : setOpen(true)}>
        {t("safetyInvite")}<span aria-hidden className="text-xl">{open ? "−" : "+"}</span>
      </button>
      {open && <form className="grid min-w-0 gap-3 pb-2" onSubmit={e => { e.preventDefault(); if (!code) void change(false); }}>
        <p className="leading-relaxed text-stone-600">{t("safetyGuardianInfo")}</p>
        {!code && <SafetyNotice />}
        {code ? (
          <output className="rounded-xl bg-brand-50 px-2 py-3 text-center font-mono text-xl font-bold tracking-wide text-ink [overflow-wrap:anywhere]" dir="ltr">{code}</output>
        ) : <>
          <TextField label={t("safetyInviteName")} id="guardian-name" value={nickname} maxLength={20}
            autoComplete="off" disabled={disabled || busy} onChange={e => {
              setNickname(e.target.value); setConfirmed(false); setError(""); setNotice("");
            }} />
          <label className="flex min-h-11 items-start gap-2 leading-relaxed">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700" disabled={disabled || busy}
              checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
            {t("safetyAttest")}
          </label>
          <button className="btn-primary" type="submit" disabled={disabled || busy || !confirmed || !nickname.trim()}>
            {t("safetyGenerate")}
          </button>
        </>}
        {notice && <p role="status" className="info-note">{t(notice, { name: nickname.trim() })}</p>}
        {error && <p role="alert" className="error-note">{error}</p>}
        <button type="button" className="btn-ghost !text-rose-700" disabled={disabled || busy}
          onClick={() => void change(true)}>{t("safetyCancel")}</button>
      </form>}
    </div>
  );
}

export function MemberSafetySettings({ session }: { session: LocalSession }) {
  const { t } = useLanguage();
  const dialog = useDialog();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);

  async function run(action: "status" | "request_deletion" | "withdraw") {
    if (pending.current) return;
    const context = captureMessageCacheContext(session);
    if (!isMessageContextCurrent(context)) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const leaving = action === "withdraw";
      if (action !== "status" && !await dialog.confirm({
        title: t(leaving ? "safetyLeave" : "safetyDelete"),
        message: t(leaving ? "safetyLeaveWarning" : "safetyDeleteWarning"),
        confirmLabel: t(leaving ? "safetyLeave" : "safetyDelete"), danger: true,
      })) return;
      if (!isMessageContextCurrent(context)) return;
      const result = await memberPrivacy(session, action);
      if (!isMessageContextCurrent(context)) return;
      if (leaving) {
        clearSession();
        void getSupabaseAuth().auth.signOut({ scope: "local" }).catch(() => undefined);
        router.replace("/");
      } else {
        setRequested(result.pending);
      }
    } catch {
      if (isMessageContextCurrent(context)) setFailed(true);
    } finally {
      pending.current = false;
      if (isMessageContextCurrent(context)) setBusy(false);
    }
  }

  return (
    <div className="min-w-0 rounded-2xl border border-stone-200 bg-white px-4 py-1">
      <SafetyNotice />
      <button type="button" aria-expanded={open} className="min-h-11 w-full border-t border-stone-100 text-left text-sm font-semibold text-brand-800"
        disabled={busy} onClick={() => { setOpen(!open); if (!open) void run("status"); }}>
        {t("safetyManage")}
      </button>
      {open && <div className="grid gap-2 pb-2 text-sm leading-relaxed">
        <p>{t("safetyDeleteWarning")}</p>
        <PublicInfoLinks />
        {requested ? <p role="status" className="info-note">{t("safetyPending")}</p> :
          <button type="button" disabled={busy} className="btn-secondary" onClick={() => void run("request_deletion")}>{t("safetyDelete")}</button>}
        {!session.is_admin && <button type="button" disabled={busy} className="btn-ghost !text-rose-700" onClick={() => void run("withdraw")}>{t("safetyLeave")}</button>}
        {failed && <p role="alert" className="error-note">{t("safetyUnavailable")}</p>}
      </div>}
    </div>
  );
}
