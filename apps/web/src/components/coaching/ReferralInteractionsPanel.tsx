"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, X } from "lucide-react";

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

function formatWhenFull(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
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

function DetailField({ label, value }: { label: string; value?: string | null }) {
  const display = value?.trim() ? value : "—";
  return (
    <div className="border-b border-border-soft py-3 last:border-b-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-1 break-all font-mono text-sm text-text-primary">{display}</dd>
    </div>
  );
}

function InteractionDetail({
  row,
  onBack,
}: {
  row: ReferralInteraction;
  onBack: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-border-soft px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border-soft text-text-muted transition hover:border-primary/40 hover:text-text-primary"
          aria-label="Back to list"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-text-primary">
            {row.step || row.event_type || row.kind}
          </p>
          <p className="truncate text-xs text-text-muted">{formatWhenFull(row.occurred_at)}</p>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2 sm:px-6">
        <dl>
          <DetailField label="IP address" value={row.ip_address || (row.identity.startsWith("sess:") ? null : row.identity)} />
          <DetailField label="Session ID" value={row.session_id} />
          <DetailField label="Referral code" value={row.code} />
          <DetailField label="Post / link name" value={row.link_label} />
          <DetailField label="Interaction type" value={row.kind} />
          <DetailField label="Event" value={row.event_type} />
          <DetailField label="Funnel step" value={row.step} />
          <DetailField label="Device" value={row.device_type} />
          <DetailField label="Country" value={row.country_code} />
          <DetailField label="Region" value={row.region} />
          <DetailField label="Timezone" value={row.timezone} />
          <DetailField
            label="Dwell time"
            value={
              row.duration_seconds != null && row.duration_seconds > 0
                ? `${row.duration_seconds}s`
                : null
            }
          />
          <DetailField label="Referrer URL" value={row.referrer} />
          <DetailField label="Occurred at" value={formatWhenFull(row.occurred_at)} />
          <DetailField label="Record ID" value={row.id} />
        </dl>
      </div>
    </div>
  );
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
  const [selected, setSelected] = useState<ReferralInteraction | null>(null);

  useEffect(() => {
    if (!open || !fetchInput) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelected(null);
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

  const handleClose = () => {
    setSelected(null);
    onClose();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#080808]">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-soft px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-text-primary">
            {selected ? "Interaction details" : "Click interactions"}
          </h2>
          <p className="truncate text-sm text-text-muted">
            {selected
              ? `${rowSummary(selected)} · tap back for the list`
              : `${scopeLabel} · newest first · tap a row for details`}
          </p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-soft text-text-muted transition hover:border-primary/40 hover:text-text-primary"
          aria-label="Close interactions"
        >
          <X size={18} />
        </button>
      </header>

      {selected ? (
        <InteractionDetail row={selected} onBack={() => setSelected(null)} />
      ) : (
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
                <li key={`${row.kind}-${row.id}`}>
                  <button
                    type="button"
                    onClick={() => setSelected(row)}
                    className="block w-full truncate px-4 py-3 text-left font-mono text-[12px] text-text-secondary transition hover:bg-surface-muted hover:text-text-primary sm:px-6 sm:text-[13px]"
                  >
                    {formatInteractionLine(row)}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-6 py-16 text-center text-sm text-text-muted">
              No interactions yet for this scope. Share your link and check back after someone
              clicks.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function rowSummary(row: ReferralInteraction): string {
  return [row.identity, row.code, row.link_label].filter(Boolean).join(" · ");
}
