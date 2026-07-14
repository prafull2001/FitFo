"use client";

import { X } from "lucide-react";

import type { ReferralCsvPeriod } from "@/lib/coachingApi";

const PERIOD_OPTIONS: { value: ReferralCsvPeriod; label: string; sub: string }[] = [
  { value: 7, label: "Last 7 days", sub: "Recent week of clicks and conversions" },
  { value: 60, label: "Last 60 days", sub: "Two-month rolling window" },
  { value: "lifetime", label: "Lifetime", sub: "All data since the link was created" },
];

export function ReferralCsvExportModal({
  open,
  title,
  onClose,
  onSelect,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  onSelect: (period: ReferralCsvPeriod) => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="referral-csv-export-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border-soft bg-surface p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2 id="referral-csv-export-title" className="text-lg font-semibold text-text-primary">
              {title}
            </h2>
            <p className="mt-1 text-sm text-text-muted">Choose a time range for your download.</p>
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

        <div className="space-y-2">
          {PERIOD_OPTIONS.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              onClick={() => {
                onSelect(option.value);
                onClose();
              }}
              className="flex w-full flex-col rounded-xl border border-border-soft bg-surface-muted/50 px-4 py-3 text-left transition hover:border-primary/40 hover:bg-primary/5"
            >
              <span className="text-sm font-semibold text-text-primary">{option.label}</span>
              <span className="mt-0.5 text-xs text-text-muted">{option.sub}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
