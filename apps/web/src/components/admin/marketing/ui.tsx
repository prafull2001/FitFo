"use client";

/**
 * Shared primitives for the marketing dashboard.
 *
 * The existing admin pages each redeclare their own `inputClass` / `cardClass`
 * constants and their own status-chip maps, which is why they have already
 * drifted apart. This module is the one copy: it uses the same Tailwind theme
 * tokens (bg-surface, border-border, text-text-secondary, bg-primary) as the
 * rest of /admin, so it looks native without hard-coding hex values.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const cardClass = "rounded-2xl border border-border bg-surface p-4 sm:p-5";
export const cardTitleClass = "font-display text-lg font-bold text-text-primary";
export const inputClass =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60";
export const ghostButtonClass =
  "rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-40";
export const primaryButtonClass =
  "rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-black disabled:opacity-40";
export const dangerButtonClass =
  "rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40";
export const labelClass = "text-xs font-medium text-text-secondary";

export function Card({
  title,
  actions,
  children,
  className = "",
}: {
  title?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`${cardClass} ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title ? <h2 className={cardTitleClass}>{title}</h2> : <span />}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className={labelClass}>{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-snug text-text-muted">{hint}</span> : null}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const { className = "", ...rest } = props;
  return <input {...rest} className={`${inputClass} ${className}`} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = "", ...rest } = props;
  return <textarea {...rest} className={`${inputClass} ${className}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const { className = "", ...rest } = props;
  return <select {...rest} className={`${inputClass} ${className}`} />;
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-xl border border-border-soft px-3 py-2.5 text-left hover:border-border disabled:opacity-50"
    >
      <span
        className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
          checked ? "bg-primary" : "bg-border"
        }`}
      >
        <span
          className={`h-4 w-4 rounded-full bg-white transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-text-primary">{label}</span>
        {hint ? <span className="block text-[11px] leading-snug text-text-muted">{hint}</span> : null}
      </span>
    </button>
  );
}

const STATUS_STYLES: Record<string, string> = {
  active: "bg-emerald-500/15 text-emerald-300",
  enabled: "bg-emerald-500/15 text-emerald-300",
  delivered: "bg-emerald-500/15 text-emerald-300",
  subscribed: "bg-emerald-500/15 text-emerald-300",
  forwarded: "bg-emerald-500/15 text-emerald-300",
  sent: "bg-sky-500/15 text-sky-300",
  draft: "bg-surface-muted text-text-secondary",
  disabled: "bg-surface-muted text-text-secondary",
  unknown: "bg-surface-muted text-text-secondary",
  closed: "bg-surface-muted text-text-secondary",
  skipped: "bg-amber-500/15 text-amber-300",
  paused: "bg-amber-500/15 text-amber-300",
  pending: "bg-amber-500/15 text-amber-300",
  queued: "bg-amber-500/15 text-amber-300",
  claimed: "bg-amber-500/15 text-amber-300",
  open: "bg-primary-soft text-primary-soft-text",
  completed: "bg-sky-500/15 text-sky-300",
  converted: "bg-violet-500/15 text-violet-300",
  failed: "bg-red-500/15 text-red-300",
  bounced: "bg-red-500/15 text-red-300",
  unsubscribed: "bg-red-500/15 text-red-300",
  complained: "bg-red-500/15 text-red-300",
  suppressed: "bg-red-500/15 text-red-300",
  archived: "bg-surface-muted text-text-muted",
};

export function StatusPill({ status, label }: { status: string; label?: string }) {
  const style = STATUS_STYLES[status] ?? "bg-surface-muted text-text-secondary";
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${style}`}>
      {label ?? status}
    </span>
  );
}

export function StatChips({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts).filter(([key]) => key !== "total");
  if (!entries.length) return <span className="text-xs text-text-muted">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {entries.map(([status, count]) => (
        <StatusPill key={status} status={status} label={`${status} ${count}`} />
      ))}
    </span>
  );
}

export function Metric({
  label,
  value,
  sub,
  tone = "default",
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: "default" | "good" | "warn" | "bad";
}) {
  const toneClass = {
    default: "text-text-primary",
    good: "text-emerald-300",
    warn: "text-amber-300",
    bad: "text-red-300",
  }[tone];
  return (
    <div className="rounded-xl border border-border-soft bg-surface-muted/40 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p className={`mt-1 font-display text-xl font-bold ${toneClass}`}>{value}</p>
      {sub ? <p className="mt-0.5 text-[11px] leading-snug text-text-muted">{sub}</p> : null}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
      <p className="text-sm font-medium text-text-secondary">{title}</p>
      {hint ? <p className="mt-1 text-xs text-text-muted">{hint}</p> : null}
    </div>
  );
}

export function ErrorNote({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
      {message}
    </p>
  );
}

export function InfoNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-border-soft bg-surface-muted/50 px-3 py-2 text-[12px] leading-relaxed text-text-muted">
      {children}
    </p>
  );
}

export function WarnNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] leading-relaxed text-amber-200">
      {children}
    </p>
  );
}

/** A modal that requires typing an exact phrase — used before anything sends. */
export function ConfirmModal({
  open,
  title,
  children,
  confirmLabel = "Confirm",
  requirePhrase,
  busy,
  danger,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  // The body is a separate component so it unmounts when the modal closes.
  // That is what resets the typed phrase — resetting it from an effect would
  // leave the previous confirmation's text in the box for one render, which on
  // a "type the campaign name to send" gate is one render too many.
  if (!open) return null;
  return (
    <ConfirmModalBody
      title={title}
      confirmLabel={confirmLabel}
      requirePhrase={requirePhrase}
      busy={busy}
      danger={danger}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {children}
    </ConfirmModalBody>
  );
}

type ConfirmModalProps = {
  open: boolean;
  title: string;
  children: React.ReactNode;
  confirmLabel?: string;
  requirePhrase?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

function ConfirmModalBody({
  title,
  children,
  confirmLabel = "Confirm",
  requirePhrase,
  busy,
  danger,
  onConfirm,
  onCancel,
}: Omit<ConfirmModalProps, "open">) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const unlocked = !requirePhrase || typed.trim() === requirePhrase;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>{title}</h3>
        <div className="mt-3 space-y-3 text-sm text-text-secondary">{children}</div>
        {requirePhrase ? (
          <div className="mt-4">
            <Field label={`Type “${requirePhrase}” to confirm`}>
              <TextInput
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder={requirePhrase}
                autoFocus
              />
            </Field>
          </div>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || !unlocked}
            className={danger ? dangerButtonClass : primaryButtonClass}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Minimal toast stack — the admin app has no global toast system. */
export type Toast = { id: number; message: string; tone: "ok" | "error" };

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  // These identities have to be stable. They are threaded down as `onError` /
  // `onNotice` into panels that list them in effect dependency arrays; a fresh
  // function every render would re-fire those effects on every render, and the
  // live preview's effect calls setState — which is a render loop, not just
  // wasted work.
  const push = useCallback((message: string, tone: Toast["tone"] = "ok") => {
    counter.current += 1;
    const id = counter.current;
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 5200);
  }, []);

  const pushOk = useCallback((message: string) => push(message, "ok"), [push]);
  const pushError = useCallback((message: string) => push(message, "error"), [push]);

  return { toasts, pushOk, pushError };
}

export function ToastStack({ toasts }: { toasts: Toast[] }) {
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-6 right-6 z-[60] flex w-full max-w-sm flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto rounded-xl border px-4 py-3 text-sm shadow-lg ${
            toast.tone === "error"
              ? "border-red-500/40 bg-red-950/90 text-red-200"
              : "border-border bg-surface-raised text-text-primary"
          }`}
        >
          {toast.message}
        </div>
      ))}
    </div>
  );
}

/** Debounce a value — used by search boxes and the live email preview. */
export function useDebounced<T>(value: T, delay = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatMs(value?: number | null): string {
  if (!value) return "—";
  if (value < 1000) return `${value}ms`;
  const seconds = value / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

export function formatUsd(value?: number | null): string {
  if (value === null || value === undefined) return "—";
  if (value === 0) return "$0.00";
  return value < 0.01 ? `$${value.toFixed(5)}` : `$${value.toFixed(2)}`;
}

export function pct(value?: number | null): string {
  return value === null || value === undefined ? "—" : `${value}%`;
}

/** Hours 0-23 as select options, labelled the way a person reads a clock. */
export function useHourOptions() {
  return useMemo(
    () =>
      Array.from({ length: 24 }, (_, hour) => ({
        value: hour,
        label: `${((hour + 11) % 12) + 1}${hour < 12 ? "am" : "pm"}`,
      })),
    [],
  );
}

export const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
];
