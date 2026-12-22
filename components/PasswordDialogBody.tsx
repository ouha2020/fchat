"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useLanguage } from "./LanguageProvider";
import { PasswordField, advanceEntryField } from "./ui/AccountFields";
import type { AdminPasswordResult, ResetAdminPasswordResult, SaveAccountPassword } from "./Dialog";

type PasswordDialogProps =
  | { mode: "adminPassword"; onResolve: (value: AdminPasswordResult | null) => void }
  | { mode: "resetAdminPassword"; onResolve: (value: ResetAdminPasswordResult | null) => void }
  | { mode: "accountPassword"; onSave: SaveAccountPassword; onResolve: (value: null) => void };

export default function PasswordDialogBody(props: PasswordDialogProps & { title: string }) {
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
      <h2 className="text-lg font-bold text-ink">{props.title}</h2>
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
