"use client";

import type { CoachingReferralAnalytics } from "@/lib/coachingApi";

const STEP_LABELS: Record<string, string> = {
  storefront_land: "Landed on page",
  email_field: "Email field",
  name_field: "Name field",
  phone_field: "Phone field",
  checkout_start: "Started checkout",
  stripe_embedded: "Stripe payment",
  payment_complete: "Paid",
};

function labelForStep(step: string): string {
  return STEP_LABELS[step] || step.replace(/_/g, " ");
}

function BarList({
  title,
  subtitle,
  rows,
}: {
  title: string;
  subtitle?: string;
  rows: { label: string; count: number }[];
}) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-6">
      <p className="text-sm font-semibold text-text-primary">{title}</p>
      {subtitle ? <p className="mt-1 text-xs text-text-muted">{subtitle}</p> : null}
      <div className="mt-5 space-y-3">
        {rows.length ? (
          rows.map((row) => (
            <div key={row.label}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-text-secondary">{row.label}</span>
                <span className="tabular-nums text-text-muted">{row.count}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
                <div
                  className="h-full rounded-full bg-linear-to-r from-primary/90 to-primary/40"
                  style={{ width: `${Math.max(8, (row.count / max) * 100)}%` }}
                />
              </div>
            </div>
          ))
        ) : (
          <p className="text-sm text-text-muted">No data yet — share your link to start tracking.</p>
        )}
      </div>
    </div>
  );
}

export function ReferralBehaviorCharts({ analytics }: { analytics: CoachingReferralAnalytics }) {
  const formRows = analytics.form_steps.map((step) => ({
    label: labelForStep(step.step),
    count: step.sessions,
    drop_pct: step.drop_pct,
  }));
  const formMax = Math.max(...formRows.map((r) => r.count), 1);

  return (
    <div className="mb-8 space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border-soft bg-surface p-5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Sessions</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-text-primary">
            {analytics.sessions.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-text-muted">Unique visitors with ?ref=</p>
        </div>
        <div className="rounded-2xl border border-border-soft bg-surface p-5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Avg. time on page</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-text-primary">
            {analytics.avg_dwell_seconds}s
          </p>
          <p className="mt-1 text-xs text-text-muted">Before leaving or converting</p>
        </div>
        <div className="rounded-2xl border border-border-soft bg-surface p-5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Biggest drop-offs</p>
          <p className="mt-2 text-sm font-semibold text-text-primary">
            {analytics.hangups.length
              ? analytics.hangups.map((h) => labelForStep(h.step)).join(" · ")
              : "Not enough traffic yet"}
          </p>
          <p className="mt-1 text-xs text-text-muted">Where people stall in the funnel</p>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <BarList
          title="Device type"
          subtitle="Approximate — from browser"
          rows={analytics.devices.map((d) => ({
            label: d.label.charAt(0).toUpperCase() + d.label.slice(1),
            count: d.count,
          }))}
        />
        <BarList
          title="Approximate location"
          subtitle="From timezone / locale — not exact GPS"
          rows={analytics.countries.map((c) => ({
            label: c.label,
            count: c.count,
          }))}
        />
      </div>

      <div className="rounded-2xl border border-border-soft bg-surface p-6">
        <p className="text-sm font-semibold text-text-primary">Checkout form progression</p>
        <p className="mt-1 text-xs text-text-muted">
          How far visitors get before paying — higher bars mean more people reached that step
        </p>
        <div className="mt-5 space-y-3">
          {formRows.map((row, index) => (
            <div key={row.label}>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-text-secondary">{row.label}</span>
                <span className="shrink-0 tabular-nums text-text-muted">
                  {row.count}
                  {index > 0 && row.drop_pct > 0 ? (
                    <span className="ml-2 text-amber-400/90">−{row.drop_pct}%</span>
                  ) : null}
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-surface-muted">
                <div
                  className="h-full rounded-full bg-linear-to-r from-violet-500/80 to-primary/50"
                  style={{ width: `${Math.max(6, (row.count / formMax) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
