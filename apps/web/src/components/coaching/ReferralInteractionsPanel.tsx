"use client";

import { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";

import {
  fetchReferralInteractions,
  type ReferralInteraction,
} from "@/lib/coachingApi";

function formatWhen(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatInteractionLine(row: ReferralInteraction): string {
  const parts = [
    row.identity,
    row.device_type || "?",
    row.geo || row.timezone || "?",
    row.step || row.event_type || row.kind,
    formatWhen(row.occurred_at),
    row.code || null,
    row.link_label || null,
  ].filter(Boolean);
  return parts.join(" · ");
}

export function ReferralInteractionsPanel({
  open,
  onClose,
  scopeLabel,
  fetchInput,
}: {
  open: boolean;
  onClose: () => void;
  scopeLabel: string;
  fetchInput:
    | { creatorEmail: string; linkId?: string }
    | { coachHandle: string; viewerEmail: string; linkId?: string }
    | null;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ReferralInteraction[]>([]);

  useEffect(() => {
    if (!open || !fetchInput) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchReferralInteractions({ ...fetchInput, limit: 250 })
      .then((data) => {
        if (!cancelled) setRows(data.interactions ?? []);
      })
      .catch((e) => {
        if (!cancelled) {
          setRows([]);
          setError(e instanceof Error ? e.message : "Could not load interactions.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, fetchInput]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#080808]">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-soft px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-text-primary">Click interactions</h2>
          <p className="truncate text-sm text-text-muted">
            {scopeLabel} · newest first · one line per visit or funnel step
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-soft text-text-muted transition hover:border-primary/40 hover:text-text-primary"
          aria-label="Close interactions"
        >
          <X size={18} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-6 py-16 text-sm text-text-muted">
            <Loader2 size={16} className="animate-spin" />
            Loading interactions…
          </div>
        ) : error ? (
          <p className="px-6 py-16 text-center text-sm text-red-400">{error}</p>
        ) : rows.length ? (
          <ul className="divide-y divide-border-soft">
            {rows.map((row) => (
              <li
                key={`${row.kind}-${row.id}`}
                className="truncate px-4 py-3 font-mono text-[12px] text-text-secondary sm:px-6 sm:text-[13px]"
                title={formatInteractionLine(row)}
              >
                {formatInteractionLine(row)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-6 py-16 text-center text-sm text-text-muted">
            No interactions yet for this scope. Share your link and check back after someone clicks.
          </p>
        )}
      </div>
    </div>
  );
}
