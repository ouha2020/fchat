"use client";

import { ArrowRightOnRectangleIcon, ChevronRightIcon, KeyIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter } from "next/navigation";
import LanguagePicker from "@/components/ui/LanguagePicker";
import { useIntentLink } from "@/components/ui/useIntentLink";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useEntryLanguage } from "@/components/EntryLanguageProvider";
import EnvWarning from "@/components/EnvWarning";
import { useToast } from "@/components/Toast";
import { clearSession, loadSession, saveSession } from "@/lib/authLocal";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { isSupabaseConfigured } from "@/lib/supabaseConfig";

const loadAccount = () => Promise.all([
  import("@/lib/supabaseAuthClient"),
  import("@/lib/accountClient"),
]);

const entryClass = "welcome-entry native-press flex min-h-20 w-full touch-manipulation items-center gap-3 rounded-[18px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2";
const accountLinkClass = "native-press inline-flex min-h-11 min-w-11 max-w-full items-center justify-center gap-2 rounded-xl px-2 font-semibold hover:bg-white focus-visible:ring-2 focus-visible:ring-brand-600";
export default function WelcomePage({ artwork, createIcon, joinIcon }: {
  artwork: ReactNode;
  createIcon: ReactNode;
  joinIcon: ReactNode;
}) {
  const { t } = useEntryLanguage();
  const router = useRouter();
  const toast = useToast();
  const active = useRef(false);
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);
  const guestReady = useRef(false);
  const guestLink = useIntentLink(() => guestReady.current && !creating.current);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    let prefetch: number | undefined;
    async function run() {
      const local = loadSession();
      if (!local || !isSupabaseConfigured()) return;
      const context = captureMessageCacheContext(local);
      // A fast check navigates directly. Warm chat during a slow restore
      // without racing a second route request against an immediate replace.
      prefetch = window.setTimeout(() => {
        if (!cancelled && !creating.current && isMessageContextCurrent(context)) router.prefetch("/chat");
      }, 150);
      const [{ prepareChatHandoff }, { restoreEntryMember }] = await Promise.all([
        import("@/lib/memberRestore"), import("@/lib/documentMemberCheck"),
      ]);
      if (cancelled || creating.current || !isMessageContextCurrent(context)) return;
      const result = await restoreEntryMember("/", local, context);
      if (cancelled || creating.current || !isMessageContextCurrent(context)) return;
      if (result.status === "valid") {
        saveSession(result.session);
        prepareChatHandoff(result.session, context);
        router.replace("/chat");
        return true;
      }
      if (result.status === "expired") {
        clearSession();
      }
    }
    void run().catch(() => false).then(redirecting => {
      window.clearTimeout(prefetch);
      if (!cancelled && !redirecting) guestReady.current = true;
    });
    return () => {
      window.clearTimeout(prefetch);
      active.current = false;
      guestReady.current = false;
      cancelled = true;
    };
  }, [router]);

  function prepareCreateFamily() {
    void loadAccount().catch(() => undefined);
    router.prefetch("/register");
  }

  async function handleCreateFamily() {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    try {
      const [{ getSupabaseAuth }, { ensureFamilyCode }] = await loadAccount();
      if (!active.current) return;
      const { data } = await getSupabaseAuth().auth.getSession();
      if (!active.current) return;
      if (!data.session) {
        router.push("/register");
        return;
      }
      const result = await ensureFamilyCode(false);
      if (!active.current) return;
      if (result.status === "has_family" && result.session) {
        saveSession(result.session);
        toast.info(t("welcomeExisting"));
        router.replace("/chat");
        return;
      }
      if (result.status === "verified") {
        router.push("/create-family");
        return;
      }
      router.push(`/verify-family-code?status=${result.status}`);
    } catch {
      if (active.current) router.push("/login");
    } finally {
      creating.current = false;
      if (active.current) setBusy(false);
    }
  }

  return (
    <main className="welcome-page">
      <header className="welcome-illustration text-center">
        <div className="welcome-mark">
          {artwork}
        </div>
        <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-brand-950">
          HomeTree<span className="sr-only"> {t("appTitle")}</span>
        </h1>
        <p className="mt-1 px-4 text-balance text-[0.9375rem] font-medium leading-6 text-stone-600">
          {t("welcomeTagline")}
        </p>
        <div className="welcome-family">
          {artwork}
        </div>
      </header>

      <div className="welcome-actions">
        <EnvWarning />
        <div className="space-y-3">
          <button
            type="button"
            className={`${entryClass} bg-brand-500 text-brand-950 hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-60`}
            disabled={busy}
            aria-busy={busy}
            onFocus={prepareCreateFamily}
            onPointerDown={prepareCreateFamily}
            onClick={handleCreateFamily}
          >
            <EntryLabel icon={createIcon}
              title={busy ? t("commonLoading") : t("welcomeCreate")} hint={t("welcomeCreateHint")} primary />
          </button>
          <Link {...guestLink("/join")} className={`${entryClass} bg-white text-ink ring-1 ring-inset ring-stone-200 hover:bg-brand-50`}>
            <EntryLabel icon={joinIcon}
              title={t("joinTitle")} hint={t("welcomeJoinHint")} />
          </Link>
        </div>
        <div className="welcome-account-links mt-3 flex flex-wrap items-center justify-center gap-x-3 text-[0.9375rem] leading-6">
          <Link className={`${accountLinkClass} text-brand-700`} {...guestLink("/login")}>
            <ArrowRightOnRectangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{t("authLoginButton")}</span>
          </Link>
          <Link className={`${accountLinkClass} text-stone-600`} {...guestLink("/forgot-password")}>
            <KeyIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{t("authForgotLink")}</span>
          </Link>
        </div>
        <div className="mx-auto mt-3 max-w-xs"><LanguagePicker quiet /></div>
      </div>
    </main>
  );
}

function EntryLabel({ icon, title, hint, primary }: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  primary?: boolean;
}) {
  return (
    <>
      <span className={`welcome-symbol flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${primary ? "bg-white/90" : "bg-brand-50"}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="block text-lg font-bold leading-6">{title}</span>
        <span className={`mt-1 block text-sm leading-5 ${primary ? "" : "text-stone-600"}`}>{hint}</span>
      </span>
      <ChevronRightIcon className="h-5 w-5 shrink-0 text-brand-800" strokeWidth={2} aria-hidden="true" />
    </>
  );
}
