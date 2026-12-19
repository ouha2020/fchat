"use client";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import LanguagePicker from "@/components/ui/LanguagePicker";
import { useEffect, useRef, useState } from "react";

import { HomeIcon, UsersIcon } from "@/components/ui/FamilyIcons";
import { useLanguage } from "@/components/LanguageProvider";
import EnvWarning from "@/components/EnvWarning";
import { useToast } from "@/components/Toast";
import { ensureFamilyCode } from "@/lib/accountClient";
import { clearSession, loadSession, saveSession } from "@/lib/authLocal";
import { safeRestoreSession } from "@/lib/familyService";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { getSupabaseAuth } from "@/lib/supabaseAuthClient";
import { isSupabaseConfigured } from "@/lib/supabaseClient";

const entryClass = "native-press flex min-h-[76px] w-full touch-manipulation items-center gap-3 rounded-[20px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2";
const accountLinkClass = "native-press inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600";

export default function HomePage() {
  const { t } = useLanguage();
  const router = useRouter();
  const toast = useToast();
  const active = useRef(false);
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    async function run() {
      const local = loadSession();
      if (!local || !isSupabaseConfigured()) return;
      const context = captureMessageCacheContext(local);
      const result = await safeRestoreSession(local.member_id, local.member_token);
      if (cancelled || creating.current || !isMessageContextCurrent(context)) return;
      if (result.status === "valid") {
        saveSession(result.session);
        router.replace("/chat");
        return;
      }
      if (result.status === "expired") {
        clearSession();
      }
    }
    void run();
    return () => {
      active.current = false;
      cancelled = true;
    };
  }, [router]);

  async function handleCreateFamily() {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    try {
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
    <main className="welcome-page min-h-dvh bg-canvas">
      <section className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-between bg-[#fffdf8] pb-[max(env(safe-area-inset-bottom),1rem)] text-ink">
        <h1 className="sr-only">HomeTree {t("appTitle")}</h1>
        <div className="welcome-illustration relative m-auto aspect-[10/11] w-full max-w-[clamp(150px,calc(89svh-265px),448px)] shrink-0 overflow-hidden">
          <Image
            src="/welcome-home-main.png?v=no-status-20260530"
            alt=""
            fill
            priority
            className="object-cover object-top"
            sizes="(max-width: 448px) 100vw, 448px"
          />
          <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#fffdf8]" aria-hidden="true" />
        </div>

        <div className="welcome-actions shrink-0 px-5 pb-1 pt-3 min-[390px]:px-6">
          <EnvWarning />
          <div className="space-y-3">
            <button
              type="button"
              className={`${entryClass} bg-brand-500 text-brand-950 hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-60`}
              disabled={busy}
              aria-busy={busy}
              onClick={handleCreateFamily}
            >
              <EntryLabel icon={<HomeIcon className="h-8 w-8" aria-hidden="true" />}
                title={busy ? t("commonLoading") : t("welcomeCreate")} hint={t("welcomeCreateHint")} primary />
            </button>
            <Link href="/join" className={`${entryClass} bg-white text-brand-900 ring-1 ring-inset ring-brand-200 hover:bg-brand-50`}>
              <EntryLabel icon={<UsersIcon className="h-8 w-8" aria-hidden="true" />}
                title={t("joinTitle")} hint={t("welcomeJoinHint")} />
            </Link>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-1 text-sm text-stone-600">
            <span>{t("authHaveAccount")}</span>
            <Link className={`${accountLinkClass} text-brand-700 underline underline-offset-4`} href="/login">
              {t("authLoginButton")}
            </Link>
            <Link className={`${accountLinkClass} text-stone-600 hover:text-brand-700`} href="/forgot-password">
              {t("authForgotLink")}
            </Link>
          </div>
          <div className="mx-auto mt-2 max-w-xs"><LanguagePicker /></div>
        </div>
      </section>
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
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${primary ? "bg-white/80" : "bg-brand-50"}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="block text-lg font-bold leading-6">{title}</span>
        <span className={`mt-0.5 block text-sm leading-5 ${primary ? "" : "text-slate-600"}`}>{hint}</span>
      </span>
      <ChevronRightIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
    </>
  );
}
