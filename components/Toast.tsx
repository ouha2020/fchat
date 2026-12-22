"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useEntryLanguage } from "./EntryLanguageProvider";
import { cx } from "./ui/classNames";

type ToastType = "success" | "error" | "info";

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

interface ToastContextValue {
  toast: (message: string, type?: ToastType) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 0;
const MAX_VISIBLE_TOASTS = 3;

export default function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const activeToastsRef = useRef<Map<number, ToastItem>>(new Map());
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const remove = useCallback((id: number) => {
    activeToastsRef.current.delete(id);
    setToasts(Array.from(activeToastsRef.current.values()));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const add = useCallback(
    (message: string, type: ToastType = "info") => {
      const active = activeToastsRef.current;
      for (const item of active.values()) {
        if (item.message === message && item.type === type) return;
      }
      if (active.size >= MAX_VISIBLE_TOASTS) {
        const oldestId = active.keys().next().value;
        if (oldestId !== undefined) remove(oldestId);
      }
      const id = nextId++;
      active.set(id, { id, message, type });
      setToasts(Array.from(active.values()));
      const timer = setTimeout(() => remove(id), type === "error" ? 6500 : 4000);
      timersRef.current.set(id, timer);
    },
    [remove],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      toast: add,
      success: (msg: string) => add(msg, "success"),
      error: (msg: string) => add(msg, "error"),
      info: (msg: string) => add(msg, "info"),
    }),
    [add],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="toast-viewport"
      >
        {toasts.map((item) => (
          <ToastBar key={item.id} item={item} onDismiss={() => remove(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastBar({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: () => void;
}) {
  const { t } = useEntryLanguage();
  return (
    <button
      type="button"
      onClick={onDismiss}
      className={cx("toast-bar", `toast-bar-${item.type}`)}
      aria-label={t("toastDismiss", { message: item.message })}
      title="关闭提示"
    >
      <span aria-hidden="true" className="text-base leading-none">
        {item.type === "success" ? "✓" : item.type === "error" ? "✕" : "ℹ"}
      </span>
      <span className="toast-message">{item.message}</span>
    </button>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) {
    throw new Error("useToast must be used inside ToastProvider");
  }
  return value;
}
