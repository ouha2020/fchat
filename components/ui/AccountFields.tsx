"use client";

import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import TextField, { Input, type TextFieldProps } from "./TextField";

export function advanceEntryField(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.enterKeyHint !== "next") return;
  const fields = Array.from(event.currentTarget.elements).filter(
    (node): node is HTMLInputElement => node instanceof HTMLInputElement && !node.disabled && node.type !== "hidden",
  );
  const next = fields[fields.indexOf(target) + 1];
  if (!next) return;
  event.preventDefault();
  if (!target.value) {
    event.currentTarget.requestSubmit();
    return;
  }
  if (target.reportValidity()) next.focus();
}

type FieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string | null;
  autoFocus?: boolean;
  enterKeyHint?: "next" | "go" | "done";
};

// A synchronous guard also covers Enter followed by a tap in the same frame.
export function useEntryForm() {
  const pending = useRef(false);
  const [issue, setIssue] = useState<{ id: string; message: string } | null>(null);
  function reject(id: string, message: string) {
    setIssue({ id, message });
    document.getElementById(id)?.focus();
  }
  function fieldError(id: string) {
    return issue?.id === id ? issue.message : null;
  }
  function clearIssue() {
    setIssue(null);
  }
  return { pending, reject, fieldError, clearIssue };
}

export function EmailField({ onChange, ...props }: FieldProps) {
  return (
    <TextField {...props} type="email" inputMode="email" autoComplete="email"
      autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-required="true"
      placeholder="name@example.com" onChange={(event) => onChange(event.target.value)} />
  );
}

export function FamilyCodeField({ onChange, autoComplete, ...props }: FieldProps & {
  autoComplete: "one-time-code" | "off";
  labelAction?: TextFieldProps["labelAction"];
  placeholder?: string;
  hint?: string;
  onBlur?: TextFieldProps["onBlur"];
}) {
  const { t } = useLanguage();
  const [pasteError, setPasteError] = useState(false);
  return (
    <TextField {...props} error={pasteError ? t("accountCodeTooLong") : props.error} autoComplete={autoComplete} aria-required="true" maxLength={12}
      autoCapitalize="characters" autoCorrect="off" spellCheck={false} dir="ltr"
      className="tracking-widest uppercase"
      onPaste={(event) => {
        // Trim surrounding whitespace before maxLength truncates a pasted code.
        const input = event.currentTarget;
        const paste = event.clipboardData.getData("text").trim().normalize("NFKC").toUpperCase();
        if (!paste) return;
        const next = input.value.slice(0, input.selectionStart ?? 0) + paste +
          input.value.slice(input.selectionEnd ?? input.value.length);
        event.preventDefault();
        input.setCustomValidity(next.length > input.maxLength ? t("accountCodeTooLong") : "");
        setPasteError(next.length > input.maxLength);
        if (next.length <= input.maxLength) onChange(next);
        else input.focus();
      }}
      onChange={(event) => {
        event.currentTarget.setCustomValidity("");
        setPasteError(false);
        onChange(event.target.value.normalize("NFKC").toUpperCase());
      }} />
  );
}

export function PasswordField({ id, value, label, onChange, disabled, error, autoFocus,
  enterKeyHint, current = false, showHint = false, labelAction, placeholder }: FieldProps & {
  labelAction?: TextFieldProps["labelAction"];
  placeholder?: string;
  current?: boolean;
  showHint?: boolean | "inline";
}) {
  const { t } = useLanguage();
  const [revealed, setRevealed] = useState(false);
  const visible = revealed && !disabled;
  const description = useId();
  useEffect(() => {
    if (!revealed) return;
    const hide = () => setRevealed(false);
    const hideInBackground = () => { if (document.hidden) hide(); };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", hideInBackground);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", hideInBackground);
    };
  }, [revealed]);
  const Icon = visible ? EyeSlashIcon : EyeIcon;
  return (
    <div className="min-w-0">
      {showHint === "inline" || labelAction ? (
        <div className={labelAction ? "flex flex-wrap items-center justify-between gap-x-2" : "mb-2 flex flex-wrap items-baseline justify-between gap-x-2"}>
          <label className="label !mb-0" htmlFor={id}>{label}</label>
          {labelAction}
          {showHint === "inline" && !error && <span id={description} className="text-sm text-stone-600">{t("accountPasswordHint")}</span>}
        </div>
      ) : (
        <label className="label" htmlFor={id}>{label}</label>
      )}
      <div className="relative" onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(false);
      }}>
        <Input id={id} className="!pr-12" autoFocus={autoFocus} value={value} disabled={disabled}
          type={visible ? "text" : "password"} placeholder={placeholder} autoComplete={current ? "current-password" : "new-password"}
          autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint={enterKeyHint}
          aria-required="true" invalid={!!error} aria-describedby={error || showHint ? description : undefined}
          onChange={(event) => onChange(event.target.value)} />
        <button type="button" disabled={disabled} aria-controls={id} aria-pressed={visible}
          aria-label={t(visible ? "accountHidePassword" : "accountShowPassword", { label })}
          className="absolute inset-y-0 right-0 flex min-h-11 w-11 items-center justify-center rounded-xl text-slate-600"
          onPointerDown={(e) => e.preventDefault()} onClick={() => setRevealed(!visible)}>
          <Icon aria-hidden className="h-5 w-5" />
        </button>
      </div>
      {error ? <p id={description} role="alert" className="field-error-text">{error}</p> :
        showHint === true ? <p id={description} className="field-hint">{t("accountPasswordHint")}</p> : null}
    </div>
  );
}
