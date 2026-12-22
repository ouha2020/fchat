"use client";

import Link from "next/link";
import { createLatestRequestGate } from "@/lib/latestRequest";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";

import type { HealthCheck, HealthReport, HealthStatus } from "@/lib/admin/systemHealth";

import { healthLabels } from "./dictionary";

function useHealthLanguage() {
  const { language, t: common } = useLanguage();
  const t = useCallback(
    (key: string) => healthLabels[language][key] ?? common(key),
    [language, common],
  );
  return { language, t };
}

const STATUS_CLASS: Record<HealthStatus, string> = {
  pass: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  fail: "bg-red-50 text-red-700 ring-red-200",
  warn: "bg-amber-50 text-amber-700 ring-amber-200",
  info: "bg-slate-100 text-slate-600 ring-slate-200",
};

const STATUS_LABEL: Record<HealthStatus, string> = {
  pass: "healthPass",
  fail: "healthFail",
  warn: "healthWarn",
  info: "healthInfo",
};

export default function SystemHealthPage() {
  const { language, t } = useHealthLanguage();
  const request = useRef<AbortController | null>(null);
  const copyRequests = useRef(createLatestRequestGate());
  const clipboardBusy = useRef(false);
  const copiedTimer = useRef<number | null>(null);
  const secretInput = useRef<HTMLInputElement>(null);
  const [copyError, setCopyError] = useState(false);
  const [secret, setSecret] = useState("");
  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const copies = copyRequests.current;
    const clearPage = () => {
      request.current?.abort();
      copies.invalidate();
      request.current = null;
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      setSecret("");
      setReport(null);
      setLoading(false);
      setError(null);
      setCopied(false);
      setCopyError(false);
    };
    window.addEventListener("pagehide", clearPage);
    // The pre-rendered form has no submit handler or pagehide cleanup yet.
    setInteractive(true);
    return () => {
      request.current?.abort();
      copies.invalidate();
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      window.removeEventListener("pagehide", clearPage);
    };
  }, []);

  const headline = useMemo(() => {
    if (!report) return t("healthWaiting");
    if (report.summary.failed > 0) return t("healthFailure");
    if (report.summary.warnings > 0) return t("healthWarning");
    return t("healthOK");
  }, [report, t]);

  const checkSections = useMemo(() => {
    if (!report) return [];
    const rows = report.groups.flatMap((group) =>
      group.checks.map((check) => ({ ...check, groupLabel: group.label })),
    );
    return [
      { id: "fail", title: t("healthMissing"), checks: rows.filter((check) => check.status === "fail") },
      { id: "warn", title: t("healthWarn"), checks: rows.filter((check) => check.status === "warn") },
      { id: "pass", title: t("healthPass"), checks: rows.filter((check) => check.status === "pass") },
      { id: "info", title: t("healthInfo"), checks: rows.filter((check) => check.status === "info") },
    ].filter((section) => section.checks.length > 0);
  }, [report, t]);

  async function runCheck() {
    if (request.current) return;
    const clean = secret.trim();
    if (!clean) {
      setError(t("healthRequired"));
      secretInput.current?.focus();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    copyRequests.current.invalidate();
    setLoading(true);
    setReport(null);
    setCopyError(false);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch("/api/admin/system-health", {
        headers: { Authorization: `Bearer ${clean}` },
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = (await res.json().catch(() => null)) as
        | HealthReport
        | { message?: string; error?: string }
        | null;
      if (controller.signal.aborted) return;
      if (!res.ok || !payload || !("groups" in payload) || !Array.isArray(payload.groups) || !payload.summary) {
        throw new Error(
          payload && "message" in payload && payload.message
            ? payload.message
            : t("healthFailed"),
        );
      }
      setReport(payload);
    } catch (err) {
      if (controller.signal.aborted) return;
      setReport(null);
      setError(err instanceof Error ? err.message : t("healthFailed"));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  async function copyReport() {
    if (!report || clipboardBusy.current) return;
    clipboardBusy.current = true;
    const current = copyRequests.current.begin();
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      if (!current()) return;
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      setCopied(true);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      if (current()) setCopyError(true);
    } finally {
      clipboardBusy.current = false;
    }
  }

  return (
    <main className="app-page gap-3">
      <Link className="back-link self-start" href="/">{t("authBackHome")}</Link>
      <header className="app-header">
        <div>
          <p className="text-sm font-semibold text-brand-600">{t("healthAdmin")}</p>
          <h1 className="page-title">{t("healthCheck")}</h1>
          <p className="page-subtitle">
            {t("healthIntro")}
          </p>
        </div>
      </header>

      <form className="section-card space-y-3" aria-busy={loading} onSubmit={(e) => { e.preventDefault(); void runCheck(); }}>
        <label>
          <span className="label">{t("healthSecret")}</span>
          <input
            className="field"
            type="password"
            ref={secretInput}
            disabled={!interactive || loading}
            aria-required="true"
            aria-invalid={!!error && !secret.trim()}
            aria-describedby={error ? "health-error" : undefined}
            enterKeyHint="go"
            spellCheck={false}
            autoCapitalize="none"
            value={secret}
            placeholder="SYSTEM_HEALTH_SECRET"
            autoComplete="off"
            onChange={(event) => {
              copyRequests.current.invalidate();
              setSecret(event.target.value);
              setReport(null);
              setCopied(false);
              setCopyError(false);
              if (error) setError(null);
            }}
          />
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button className="btn-primary flex-1" disabled={!interactive || loading} type="submit">
            {loading ? t("healthRunning") : t("healthRun")}
          </button>
          <button
            className="btn-ghost flex-1"
            type="button"
            disabled={loading || !report || copied}
            onClick={copyReport}
          >
            {copied ? t("healthCopied") : t("healthCopy")}
          </button>
        </div>
        {error && <p id="health-error" role="alert" className="error-note">{error}</p>}
        {copyError && <p role="alert" className="error-note">{t("settingsCopyFailed")}</p>}
      </form>

      {report ? (
        <>
          <section className="section-card">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm text-slate-500">{t("healthOverall")}</p>
                <h2 className="text-xl font-bold text-slate-950" role="status">{headline}</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {t("healthTime")} {new Date(report.checkedAt).toLocaleString(language)}
                </p>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center text-sm">
                <SummaryPill label={t("healthPass")} value={report.summary.passed} tone="pass" />
                <SummaryPill label={t("healthFail")} value={report.summary.failed} tone="fail" />
                <SummaryPill label={t("healthWarn")} value={report.summary.warnings} tone="warn" />
                <SummaryPill label={t("healthInfo")} value={report.summary.info} tone="info" />
              </div>
            </div>
          </section>

          <div className="space-y-4">
            {checkSections.map((section) => (
              <details key={section.id} open={section.id === "fail" || section.id === "warn"} className="section-card">
                <summary className="min-h-11 cursor-pointer py-2 text-base font-bold text-ink">
                  {section.title}
                  <span className="ml-2 text-sm font-medium tabular-nums text-slate-600">{section.checks.length}</span>
                </summary>
                <div className="divide-y divide-slate-100">
                  {section.checks.map((check) => (
                    <HealthCheckRow key={check.id} check={check} />
                  ))}
                </div>
              </details>
            ))}
          </div>
        </>
      ) : loading ? (
        <p role="status" className="status-note">{t("healthRunning")}</p>
      ) : (
        <section className="empty-state">
          <h2 className="text-lg font-bold text-slate-900">{t("healthEmpty")}</h2>
          <p className="mt-2 text-sm text-slate-500">
            输入{t("healthSecret")} 后运行检查。页面不会显示消息正文、token、hash、家庭代码或 Push endpoint。
          </p>
        </section>
      )}
    </main>
  );
}

function HealthCheckRow({
  check,
}: {
  check: HealthCheck & { groupLabel?: string };
}) {
  const { t } = useHealthLanguage();
  return (
    <article className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {check.groupLabel ? (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">
                {check.groupLabel}
              </span>
            ) : null}
            <h3 className="break-words text-sm font-semibold text-slate-900">
              {check.label}
            </h3>
          </div>
          {check.message ? (
            <p className="mt-1 break-words text-sm text-slate-600">{check.message}</p>
          ) : null}
        </div>
        <StatusBadge status={check.status} />
      </div>
      {check.impact || check.suggestedFix ? (
        <div className="mt-2 rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">
          {check.impact ? <p className="break-words">{t("healthImpact")} · {check.impact}</p> : null}
          {check.suggestedFix ? (
            <p className="mt-1 break-words">{t("healthSuggestion")} · {check.suggestedFix}</p>
          ) : null}
          {check.migrationName ? (
            <p className="mt-1 break-all font-mono text-xs text-slate-400">
              migration: {check.migrationName}
            </p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function SummaryPill({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: HealthStatus;
}) {
  return (
    <div className={`rounded-2xl px-3 py-2 ring-1 ${STATUS_CLASS[tone]}`}>
      <div className="text-lg font-bold">{value}</div>
      <div className="text-xs">{label}</div>
    </div>
  );
}

function StatusBadge({ status }: { status: HealthStatus }) {
  const { t } = useHealthLanguage();
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${STATUS_CLASS[status]}`}>
      {t(STATUS_LABEL[status])}
    </span>
  );
}
