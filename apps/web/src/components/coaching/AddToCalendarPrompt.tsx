"use client";

import { Calendar, X } from "lucide-react";
import { useEffect } from "react";

import type { LiveCalendarLinks } from "@/lib/liveCalendarLinks";

type AddToCalendarPromptProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  whenLabel?: string | null;
  links: LiveCalendarLinks;
  icsFileName?: string;
};

export function AddToCalendarPrompt({
  open,
  onClose,
  title = "Add to your calendar",
  subtitle = "Save the call so you don't miss it.",
  whenLabel,
  links,
  icsFileName = "fitfo-live.ics",
}: AddToCalendarPromptProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/65 p-4 sm:items-center"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-to-calendar-title"
        className="w-full max-w-md rounded-2xl border border-border-soft bg-surface p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
              Reminder
            </p>
            <h2
              id="add-to-calendar-title"
              className="mt-1 text-xl font-bold tracking-tight text-text-primary"
            >
              {title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">{subtitle}</p>
            {whenLabel ? (
              <p className="mt-2 text-sm font-semibold text-text-primary">{whenLabel}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-5 flex gap-2">
          <a
            href={links.appleHref}
            download={icsFileName}
            onClick={onClose}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[13px] font-semibold text-text-primary transition hover:border-primary/35"
          >
            Apple Calendar
          </a>
          <a
            href={links.googleHref}
            target="_blank"
            rel="noreferrer noopener"
            onClick={onClose}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[13px] font-semibold text-text-primary transition hover:border-primary/35"
          >
            <Calendar size={15} className="shrink-0 text-primary" />
            Google Calendar
          </a>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-3 w-full rounded-xl py-2.5 text-[13px] font-medium text-text-muted transition hover:text-text-secondary"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
