"use client";

import { ChevronDown, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

type CoachActionsMenuProps = {
  active: boolean | null;
  /** When true, coach is a test coach (hidden from Discover). */
  isTest?: boolean;
  deleting?: boolean;
  onDelete: () => void;
  onPassword: () => void;
  onToggleActive: () => void;
  onToggleTest?: () => void;
  /** Compact icon trigger for table rows; default labeled "Actions" for headers. */
  variant?: "icon" | "label";
};

export function CoachActionsMenu({
  active,
  isTest = false,
  deleting = false,
  onDelete,
  onPassword,
  onToggleActive,
  onToggleTest,
  variant = "label",
}: CoachActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocumentClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocumentClick);
    return () => document.removeEventListener("mousedown", onDocumentClick);
  }, [open]);

  const closeAndRun = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div ref={rootRef} className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
        className={
          variant === "icon"
            ? "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft text-text-muted transition hover:border-primary/40 hover:text-text-primary"
            : "inline-flex items-center gap-1.5 rounded-lg border border-border-soft px-3 py-2 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
        }
      >
        {variant === "icon" ? (
          <MoreHorizontal size={16} />
        ) : (
          <>
            Actions
            <ChevronDown size={14} className={open ? "rotate-180 transition" : "transition"} />
          </>
        )}
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 min-w-[168px] overflow-hidden rounded-xl border border-border-soft bg-surface py-1 shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
        >
          <MenuItem onClick={() => closeAndRun(onPassword)}>Password</MenuItem>
          <MenuItem onClick={() => closeAndRun(onToggleActive)}>
            {active ? "Deactivate" : "Activate"}
          </MenuItem>
          {onToggleTest ? (
            <MenuItem onClick={() => closeAndRun(onToggleTest)}>
              {isTest ? "Show in Discover" : "Mark as test coach"}
            </MenuItem>
          ) : null}
          <div className="my-1 border-t border-border-soft" />
          <MenuItem danger disabled={deleting} onClick={() => closeAndRun(onDelete)}>
            {deleting ? "Deleting…" : "Delete"}
          </MenuItem>
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({
  children,
  danger = false,
  disabled = false,
  onClick,
}: {
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full px-3 py-2 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
        danger
          ? "text-red-300 hover:bg-red-500/10"
          : "text-text-primary hover:bg-surface-muted"
      }`}
    >
      {children}
    </button>
  );
}
