"use client";

import {
  CalendarDaysIcon, ChatBubbleLeftRightIcon, ChevronDownIcon, ChevronRightIcon,
  GlobeAltIcon, ShieldCheckIcon, UserIcon, UsersIcon,
} from "@heroicons/react/24/outline";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useDialog } from "@/components/Dialog";
import { useEntryLanguage } from "@/components/EntryLanguageProvider";
import EnvWarning from "@/components/EnvWarning";
import { useToast } from "@/components/Toast";
import FamilyChatMark from "@/components/ui/FamilyChatMark";
import { clearSession, loadSession, saveSession } from "@/lib/authLocal";
import { LANGUAGE_OPTIONS } from "@/lib/entryLanguage";
import { captureMessageCacheContext, isMessageContextCurrent } from "@/lib/messageCacheLifecycle";
import { isSupabaseConfigured } from "@/lib/supabaseConfig";
import type { JoinDraft } from "./join/JoinForm";
import styles from "./WelcomePage.module.css";

function LoadingForm() {
  const { t } = useEntryLanguage();
  return <p role="status" className={styles.loading}>{t("commonLoading")}</p>;
}

// A direct visit can display server HTML before the input handlers attach.
// Mount controlled fields only when their input and paste handlers are ready.
const LoginForm = dynamic(() => import("./login/LoginForm"), { ssr: false, loading: LoadingForm });
const JoinForm = dynamic(() => import("./join/JoinForm"), { ssr: false, loading: LoadingForm });
const Xiaoya = dynamic(() => import("@/components/ui/Xiaoya"));
const loadAccount = () => Promise.all([
  import("@/lib/supabaseAuthClient"),
  import("@/lib/accountClient"),
]);

const entrances = [
  { id: "login", title: "welcomeLogin", hint: "welcomeLoginHint", Icon: UserIcon },
  { id: "join", title: "welcomeJoin", hint: "welcomeJoinHint", Icon: UsersIcon },
] as const;
export type EntryPanel = typeof entrances[number]["id"];

const topics = [
  { title: "welcomeChat", message: "welcomeChatInfo", Icon: ChatBubbleLeftRightIcon },
  { title: "welcomePlans", message: "welcomePlansInfo", Icon: CalendarDaysIcon },
  { title: "welcomePrivacy", message: "welcomePrivacyInfo", Icon: ShieldCheckIcon },
] as const;

export default function WelcomePage({ artwork, initialPanel }: {
  artwork: ReactNode;
  initialPanel?: EntryPanel;
}) {
  const { t, language, languageReady, preference, setLanguage } = useEntryLanguage();
  const languageLabel = LANGUAGE_OPTIONS.find(option => option.value === language)?.label;
  const router = useRouter();
  const toast = useToast();
  const dialog = useDialog();
  const active = useRef(false);
  const creating = useRef(false);
  // The HTML can be visible before React has attached the accordion handlers.
  const [ready, setReady] = useState(false);
  const [isCreating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [panel, setPanel] = useState(initialPanel);
  // Keep the join draft only for this visit. A closed login form discards its password.
  const [draft, setDraft] = useState<JoinDraft>({ code: "", nickname: "", role: null, details: false });
  const busy = !ready || !languageReady || isCreating || submitting;

  useEffect(() => {
    active.current = true;
    setReady(true);
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    // Only / may hand off a validated member. /join performs its own check,
    // and explicit account login must remain available to a signed-in member.
    if (initialPanel || panel) return;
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
        return;
      }
      if (result.status === "expired") {
        clearSession();
      }
    }
    void run().catch(() => undefined).finally(() => window.clearTimeout(prefetch));
    return () => {
      window.clearTimeout(prefetch);
      cancelled = true;
    };
  }, [router, panel, initialPanel]);

  function openOwnerLogin() {
    // A query-only navigation from /login keeps this accordion mounted.
    if (initialPanel === "login") setPanel("login");
    router.push("/login?next=owner-rejoin");
  }

  function prepareCreateFamily() {
    void loadAccount().catch(() => undefined);
    router.prefetch("/register");
  }

  async function handleCreateFamily() {
    if (creating.current || submitting) return;
    creating.current = true;
    setCreating(true);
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
      if (active.current) setCreating(false);
    }
  }

  return (
    <main className={styles.page} data-panel={panel} data-details={panel === "join" && draft.details ? true : undefined}
      aria-busy={!languageReady}>
      <header className={styles.bar}>
        <Link href="/" prefetch={false} className={styles.brand} aria-label={t("authBackHome")}
          onNavigate={event => {
            if (busy || !initialPanel) event.preventDefault();
            if (!busy) setPanel(undefined);
          }}>
          <FamilyChatMark width={34} height={36} />
          Family Chat
        </Link>
        <label className={styles.language}>
          <GlobeAltIcon aria-hidden="true" />
          <span aria-hidden="true">{languageLabel}</span>
          <ChevronDownIcon aria-hidden="true" />
          <select aria-label={t("settingsLanguage")} value={preference} disabled={!ready || !languageReady}
            onChange={event => {
              if (event.target.value === "system") return setLanguage("system");
              const option = LANGUAGE_OPTIONS.find(item => item.value === event.target.value);
              if (option) setLanguage(option.value);
            }}>
            <option value="system">{t("languageSystem")}{preference === "system" ? ` · ${languageLabel}` : ""}</option>
            {LANGUAGE_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value} lang={value}>{label}</option>
            ))}
          </select>
        </label>
      </header>

      <div className={styles.body}>
        <div className={styles.hero}>
          <div>
            <h1>{t("welcomeTagline")}</h1>
            <p>{t("welcomeChoose")}</p>
          </div>
          {panel && <div className={styles.mascot}><Xiaoya className="h-full w-full" pose="wave" loading="eager" /></div>}
        </div>
        {!panel && <div className={styles.illustration}><div className="welcome-family">{artwork}</div></div>}

        <EnvWarning />
        <div className="grid min-w-0 gap-3">
          {entrances.map(({ id, title, hint, Icon }) => {
            const open = panel === id;
            return (
              <section key={id} className={styles.card} data-expanded={open}>
                <h2>
                  <button type="button" className={styles.trigger} disabled={busy}
                    aria-expanded={open} aria-controls={`entry-${id}`} aria-labelledby={`entry-${id}-title`}
                    aria-describedby={`entry-${id}-hint`}
                    onClick={() => setPanel(open ? undefined : id)}>
                    <span className={styles.tile}><Icon aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span id={`entry-${id}-title`} className={styles.title}>{t(title)}</span>
                      <span id={`entry-${id}-hint`} className={styles.hint}>{t(hint)}</span>
                    </span>
                    <ChevronDownIcon aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-700" />
                  </button>
                </h2>
                <fieldset id={`entry-${id}`} className={styles.panel} hidden={!open} disabled={isCreating}>
                  {open && (id === "login"
                    ? <LoginForm onBusyChange={setSubmitting} />
                    : <JoinForm draft={draft} onDraftChange={setDraft} onBusyChange={setSubmitting}
                      onOwnerLogin={openOwnerLogin} />)}
                </fieldset>
              </section>
            );
          })}
        </div>
        <div className={styles.invitation}>
          <span>{t("welcomeCreateHint")}</span>
          <button type="button" className="entry-link !text-[0.9375rem]" disabled={busy} aria-busy={isCreating}
            onFocus={prepareCreateFamily} onPointerDown={prepareCreateFamily} onClick={handleCreateFamily}>
            {isCreating ? t("commonLoading") : t("welcomeCreateNew")}
            <ChevronRightIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>

      <footer className={styles.footer}>
        {topics.map(({ title, message, Icon }) => (
          <button key={title} type="button" disabled={!ready || !languageReady} aria-haspopup="dialog" onClick={() => {
            const info = { title: t(title), message: t(message) };
            if (title === "welcomePrivacy") {
              void dialog.confirm({ ...info, confirmLabel: t("welcomePolicies"), cancelLabel: t("dialogGotIt") })
                .then(open => { if (open && active.current) router.push("/privacy"); });
            } else {
              void dialog.alert(info);
            }
          }}>
            <Icon aria-hidden="true" />{t(title)}
          </button>
        ))}
      </footer>
    </main>
  );
}
