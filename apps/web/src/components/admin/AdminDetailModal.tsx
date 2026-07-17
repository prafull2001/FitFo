"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

type AdminDetailModalProps = {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Optional footer (actions) pinned below scrollable body */
  footer?: ReactNode;
  wide?: boolean;
};

export function AdminDetailModal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide = false,
}: AdminDetailModalProps) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-soft bg-surface shadow-2xl sm:rounded-2xl ${
          wide ? "max-w-6xl lg:max-w-7xl" : "max-w-2xl"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-bold text-text-primary sm:text-xl">
              {title}
            </h2>
            {subtitle ? (
              <p className="mt-0.5 truncate text-sm text-text-muted">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-soft text-text-muted transition hover:border-border hover:bg-surface-muted hover:text-text-primary"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer ? (
          <div className="shrink-0 border-t border-border-soft bg-surface-muted/30 px-5 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
