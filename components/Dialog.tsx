"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { PasswordField, advanceEntryField } from "@/components/ui/AccountFields";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  /** Return an error string if invalid, or null if valid. */
  validate?: (value: string) => string | null;
}

export interface AdminPasswordResult {
  currentPassword: string;
  newPassword: string;
}

export interface ResetAdminPasswordResult {
  newPassword: string;
}

type SaveAccountPassword = (password: string) => Promise<void>;

interface DialogContextValue {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  alert: (opts: { title: string; message: string }) => Promise<void>;
  prompt: (opts: PromptOptions) => Promise<string | null>;
  adminPassword: () => Promise<AdminPasswordResult | null>;
  resetAdminPassword: () => Promise<ResetAdminPasswordResult | null>;
  accountPassword: (save: SaveAccountPassword) => Promise<boolean>;
}

/* ------------------------------------------------------------------ */
/*  Context                                                            */
/* ------------------------------------------------------------------ */

const DialogContext = createContext<DialogContextValue | null>(null);

type ModalState =
  | { type: "none" }
  | { type: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { type: "alert"; title: string; message: string; resolve: () => void }
  | {
      type: "prompt";
      opts: PromptOptions;
      resolve: (v: string | null) => void;
    }
  | {
      type: "adminPassword";
      resolve: (v: AdminPasswordResult | null) => void;
    }
  | {
      type: "resetAdminPassword";
      resolve: (v: ResetAdminPasswordResult | null) => void;
    }
  | {
      type: "accountPassword";
      save: SaveAccountPassword;
      resolve: (saved: boolean) => void;
    };

export default function DialogProvider({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const [modal, setModal] = useState<ModalState>({ type: "none" });
  const modalRef = useRef<ModalState>({ type: "none" });
  const savingPassword = useRef<ModalState | null>(null);
  const modalKeyRef = useRef(0);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const showModal = useCallback((next: Exclude<ModalState, { type: "none" }>) => {
    // Capture before child autoFocus runs, and retain the trigger on replacement.
    if (modalRef.current.type === "none") {
      returnFocusRef.current = document.activeElement instanceof HTMLElement
        ? document.activeElement : null;
    }
    cancelModal(modalRef.current);
    modalRef.current = next;
    modalKeyRef.current += 1;
    setModal(next);
  }, []);

  useEffect(() => () => {
    cancelModal(modalRef.current);
    modalRef.current = { type: "none" };
  }, []);

  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) =>
        showModal({ type: "confirm", opts, resolve }),
      ),
    [showModal],
  );

  const alert = useCallback(
    (opts: { title: string; message: string }) =>
      new Promise<void>((resolve) =>
        showModal({
          type: "alert",
          title: opts.title,
          message: opts.message,
          resolve,
        }),
      ),
    [showModal],
  );

  const prompt = useCallback(
    (opts: PromptOptions) =>
      new Promise<string | null>((resolve) =>
        showModal({ type: "prompt", opts, resolve }),
      ),
    [showModal],
  );

  const adminPassword = useCallback(
    () =>
      new Promise<AdminPasswordResult | null>((resolve) =>
        showModal({ type: "adminPassword", resolve }),
      ),
    [showModal],
  );

  const resetAdminPassword = useCallback(
    () =>
      new Promise<ResetAdminPasswordResult | null>((resolve) =>
        showModal({ type: "resetAdminPassword", resolve }),
      ),
    [showModal],
  );

  const accountPassword = useCallback(
    (save: SaveAccountPassword) =>
      new Promise<boolean>((resolve) =>
        showModal({ type: "accountPassword", save, resolve }),
      ),
    [showModal],
  );

  const close = useCallback(() => {
    modalRef.current = { type: "none" };
    setModal({ type: "none" });
  }, []);
  const dismiss = useCallback(() => {
    if (savingPassword.current === modalRef.current) return;
    cancelModal(modalRef.current);
    close();
  }, [close]);

  async function submitPassword(password: string) {
    const active = modalRef.current;
    if (active.type !== "accountPassword" || savingPassword.current === active) return;
    // Lock dismissal and repeated submits until the non-cancellable update settles.
    savingPassword.current = active;
    try {
      await active.save(password);
      if (modalRef.current !== active) return;
      active.resolve(true);
      close();
    } finally {
      if (savingPassword.current === active) savingPassword.current = null;
    }
  }

  const value: DialogContextValue = {
    confirm,
    alert,
    prompt,
    adminPassword,
    resetAdminPassword,
    accountPassword,
  };

  return (
    <DialogContext.Provider value={value}>
      {children}
      {modal.type !== "none" && (
        <Backdrop key={modalKeyRef.current} label={getModalLabel(modal, t)} onClose={dismiss} returnFocusTarget={returnFocusRef.current}>
          {modal.type === "confirm" && (
            <ConfirmDialogBody
              opts={modal.opts}
              onResolve={(v) => {
                modal.resolve(v);
                close();
              }}
            />
          )}
          {modal.type === "alert" && (
            <AlertDialogBody
              title={modal.title}
              message={modal.message}
              onDone={() => {
                modal.resolve();
                close();
              }}
            />
          )}
          {modal.type === "prompt" && (
            <PromptDialogBody
              opts={modal.opts}
              onResolve={(v) => {
                modal.resolve(v);
                close();
              }}
            />
          )}
          {modal.type === "adminPassword" && (
            <PasswordDialogBody mode="adminPassword"
              onResolve={(v) => {
                modal.resolve(v);
                close();
              }}
            />
          )}
          {modal.type === "resetAdminPassword" && (
            <PasswordDialogBody mode="resetAdminPassword"
              onResolve={(v) => {
                modal.resolve(v);
                close();
              }}
            />
          )}
          {modal.type === "accountPassword" && (
            <PasswordDialogBody mode="accountPassword" onSave={submitPassword} onResolve={dismiss} />
          )}
        </Backdrop>
      )}
    </DialogContext.Provider>
  );
}

function cancelModal(modal: ModalState): void {
  switch (modal.type) {
    case "none":
      return;
    case "confirm":
    case "accountPassword":
      modal.resolve(false);
      return;
    case "alert":
      modal.resolve();
      return;
    default:
      modal.resolve(null);
  }
}

export function useDialog(): DialogContextValue {
  const ctx = useContext(DialogContext);
  if (!ctx)
    throw new Error("useDialog must be used inside DialogProvider");
  return ctx;
}

const passwordTitles = {
  adminPassword: "dialogChangeAdmin",
  resetAdminPassword: "dialogResetAdmin",
  accountPassword: "settingsChangeAccountPassword",
};

function getModalLabel(modal: ModalState, t: ReturnType<typeof useLanguage>["t"]): string {
  switch (modal.type) {
    case "confirm":
      return modal.opts.title;
    case "alert":
      return modal.title;
    case "prompt":
      return modal.opts.title;
    case "adminPassword":
    case "resetAdminPassword":
    case "accountPassword":
      return t(passwordTitles[modal.type]);
    default:
      return t("dialogTitle");
  }
}

/* ------------------------------------------------------------------ */
/*  Backdrop                                                           */
/* ------------------------------------------------------------------ */

function Backdrop({
  children,
  label,
  onClose,
  returnFocusTarget,
}: {
  children: ReactNode;
  label: string;
  onClose: () => void;
  returnFocusTarget: HTMLElement | null;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [viewportStyle, setViewportStyle] = useState<CSSProperties>({
    height: "100dvh",
  });

  useEffect(() => {
    const restoreTarget = returnFocusTarget;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusableElements = () =>
      Array.from(panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ) ?? []).filter((element) => element.getClientRects().length > 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusableElements();
      const first = elements[0];
      const last = elements[elements.length - 1];
      const active = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
        panelRef.current?.focus();
      } else if (event.shiftKey && (active === first || !elements.includes(active as HTMLElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !elements.includes(active as HTMLElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    const containFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) {
        panelRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("focusin", containFocus);
    const frame = window.requestAnimationFrame(() => {
      if (
        panelRef.current &&
        !panelRef.current.contains(document.activeElement)
      ) {
        panelRef.current.focus({ preventScroll: true });
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("focusin", containFocus);
      document.body.style.overflow = previousOverflow;
      if (restoreTarget?.isConnected) restoreTarget.focus({ preventScroll: true });
    };
  }, [onClose, returnFocusTarget]);

  useEffect(() => {
    const visualViewport = window.visualViewport;

    function updateViewport() {
      if (!visualViewport) {
        setViewportStyle({ height: "100dvh" });
        return;
      }
      setViewportStyle({
        height: `${visualViewport.height}px`,
        transform: `translateY(${visualViewport.offsetTop}px)`,
      });
    }

    updateViewport();
    visualViewport?.addEventListener("resize", updateViewport);
    visualViewport?.addEventListener("scroll", updateViewport);
    window.addEventListener("orientationchange", updateViewport);
    return () => {
      visualViewport?.removeEventListener("resize", updateViewport);
      visualViewport?.removeEventListener("scroll", updateViewport);
      window.removeEventListener("orientationchange", updateViewport);
    };
  }, []);

  return (
    <div
      className="fixed inset-x-0 top-0 z-[9998] flex items-end justify-center overflow-y-auto bg-black/40 px-0 py-3 backdrop-blur-[2px] sm:items-center sm:py-6"
      style={{ ...viewportStyle, "--dialog-viewport": viewportStyle.height } as CSSProperties}
      onClick={onClose}
    >
      {/* Stop propagation so clicking inside the dialog doesn't close it */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md animate-dialog-in focus:outline-none"
      >
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Confirm Dialog                                                     */
/* ------------------------------------------------------------------ */

function ConfirmDialogBody({
  opts,
  onResolve,
}: {
  opts: ConfirmOptions;
  onResolve: (v: boolean) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="dialog-panel">
      <h2 className="text-lg font-bold text-slate-900">{opts.title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-600 whitespace-pre-line">
        {opts.message}
      </p>
      <div className="dialog-actions mt-5">
        <button
          type="button"
          className="btn-secondary flex-1"
          onClick={() => onResolve(false)}
        >
          {opts.cancelLabel ?? t("commonCancel")}
        </button>
        <button
          type="button"
          className={opts.danger ? "btn-danger flex-1" : "btn-primary flex-1"}
          onClick={() => onResolve(true)}
        >
          {opts.confirmLabel ?? t("commonConfirm")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Alert Dialog                                                       */
/* ------------------------------------------------------------------ */

function AlertDialogBody({
  title,
  message,
  onDone,
}: {
  title: string;
  message: string;
  onDone: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="dialog-panel">
      <h2 className="text-lg font-bold text-slate-900">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-600 whitespace-pre-line">
        {message}
      </p>
      <div className="mt-5">
        <button
          type="button"
          className="btn-primary w-full"
          onClick={onDone}
        >
          {t("dialogGotIt")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Prompt Dialog                                                      */
/* ------------------------------------------------------------------ */

function PromptDialogBody({
  opts,
  onResolve,
}: {
  opts: PromptOptions;
  onResolve: (v: string | null) => void;
}) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(opts.defaultValue ?? "");
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (opts.validate) {
      const msg = opts.validate(trimmed);
      if (msg) {
        setError(msg);
        inputRef.current?.focus();
        return;
      }
    }
    onResolve(trimmed);
  }

  return (
    <form
      onSubmit={submit}
      className="dialog-panel"
    >
      <h2 className="text-lg font-bold text-slate-900">{opts.title}</h2>
      {opts.message && (
        <p className="mt-1 text-sm text-slate-500">{opts.message}</p>
      )}
      <input
        ref={inputRef}
        aria-label={opts.title}
        aria-invalid={!!error}
        aria-describedby={error ? "prompt-error" : undefined}
        enterKeyHint="done"
        type="text"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
        placeholder={opts.placeholder}
        className="field mt-3"
        autoFocus
      />
      {error && (
        <p id="prompt-error" className="field-error-text" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions mt-4">
        <button
          type="button"
          className="btn-secondary flex-1"
          onClick={() => onResolve(null)}
        >
          {t("commonCancel")}
        </button>
        <button type="submit" className="btn-primary flex-1">
          {opts.confirmLabel ?? t("commonConfirm")}
        </button>
      </div>
    </form>
  );
}

type PasswordDialogProps =
  | { mode: "adminPassword"; onResolve: (value: AdminPasswordResult | null) => void }
  | { mode: "resetAdminPassword"; onResolve: (value: ResetAdminPasswordResult | null) => void }
  | { mode: "accountPassword"; onSave: SaveAccountPassword; onResolve: (value: null) => void };

function PasswordDialogBody(props: PasswordDialogProps) {
  const { t } = useLanguage();
  const [current, setCurrent] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [touched, setTouched] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error_password_requirement" | "errorFallback">("idle");
  const saving = saveState === "saving";
  const changingAdmin = props.mode === "adminPassword";
  const account = props.mode === "accountPassword";
  const minimum = account ? 8 : 6;
  // Validate the first submission too. "touched" controls the messages only.
  const currentError = changingAdmin && !current.trim() ? t("error_password_required") : null;
  const newError = newPw.length < minimum ? t("dialogMinLength", { count: minimum }) : null;
  const confirmError = newPw !== confirm ? t("authPasswordMismatch") : null;

  useEffect(() => {
    // Wait until the input is enabled again before returning focus to it.
    if (saveState === "error_password_requirement" || saveState === "errorFallback") {
      document.getElementById("dialog-new")?.focus();
    }
  }, [saveState]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setTouched(true);
    if (currentError || newError || confirmError) {
      const id = currentError ? "dialog-current" : newError ? "dialog-new" : "dialog-confirm";
      document.getElementById(id)?.focus();
      return;
    }
    if (props.mode === "accountPassword") {
      const form = event.currentTarget;
      setSaveState("saving");
      try {
        await props.onSave(newPw);
      } catch (err) {
        if (!form.isConnected) return;
        setSaveState(err instanceof Error && err.message === "password_requirement"
          ? "error_password_requirement" : "errorFallback");
      }
    } else if (props.mode === "adminPassword") {
      props.onResolve({ currentPassword: current, newPassword: newPw });
    } else {
      props.onResolve({ newPassword: newPw });
    }
  }

  return (
    <form className="dialog-panel flex flex-col gap-3" onSubmit={submit} onKeyDown={advanceEntryField} aria-busy={saving}>
      <h2 className="text-lg font-bold text-ink">{t(passwordTitles[props.mode])}</h2>
      {!changingAdmin && (
        <p className="text-sm leading-relaxed text-slate-600">{t(account ? "accountPasswordNote" : "dialogAdminNote")}</p>
      )}
      {changingAdmin && (
        <PasswordField current autoFocus id="dialog-current" label={t("dialogCurrentPassword")} value={current}
          onChange={setCurrent} error={touched ? currentError : null} enterKeyHint="next" />
      )}
      <PasswordField autoFocus={!changingAdmin} id="dialog-new" label={t("authNewPasswordLabel")}
        value={newPw} disabled={saving} onChange={(value) => { setNewPw(value); setSaveState("idle"); }}
        error={saveState === "error_password_requirement" ? t(saveState) : touched ? newError : null}
        enterKeyHint="next" showHint={account} />
      <PasswordField id="dialog-confirm" label={t("authConfirmNewPasswordLabel")} value={confirm}
        disabled={saving} onChange={setConfirm} error={touched ? confirmError : null} enterKeyHint="go" />
      {saveState === "errorFallback" && <p role="alert" className="field-error-text">{t(saveState)}</p>}
      <div className="dialog-actions mt-2">
        <button type="button" className="btn-secondary flex-1" disabled={saving} onClick={() => props.onResolve(null)}>
          {t("commonCancel")}
        </button>
        <button type="submit" className="btn-primary flex-1" disabled={saving}>
          {t(saving ? "authUpdatePasswordBusy" : props.mode === "resetAdminPassword" ? "dialogConfirmReset" : "authUpdatePasswordButton")}
        </button>
      </div>
    </form>
  );
}
