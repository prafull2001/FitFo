"use client";

import { useEffect, useState } from "react";

import { isHttpsUrl } from "@/lib/embedUrl";

interface FunnelStep {
  event: string;
  label: string;
  events: number;
  people: number;
  conversion_from_top: number;
  conversion_from_prev: number;
  kind?: "ordered" | "intent";
}

interface RecentTrial {
  at: string | null;
  email: string | null;
  name: string | null;
  distinct_id: string | null;
}

interface FunnelSummary {
  configured: boolean;
  days: number;
  source: string;
  generated_at: string;
  steps: FunnelStep[];
  recent_trials?: RecentTrial[];
  totals: {
    views: number;
    trials_started: number;
    signed_up?: number;
    view_to_trial_pct: number;
  };
  missing_config: string[];
}

const DAY_OPTIONS = [7, 30, 90] as const;
const LANDING_PATH = "/coaching/jacob-and-nuno";

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function Metric({
  label,
  value,
  suffix,
}: {
  label: string;
  value: number;
  suffix?: string;
}) {
  return (
    <div className="rounded-xl border border-border-soft bg-background/50 px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-[0.16em] text-text-muted">
        {label}
      </p>
      <p
        className="mt-1 text-2xl font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value.toLocaleString()}
        {suffix ? <span className="text-lg text-text-secondary">{suffix}</span> : null}
      </p>
    </div>
  );
}

export function TwoOnOneFunnelSummary({
  projectUrl,
}: {
  projectUrl: string | null;
}) {
  const [days, setDays] = useState<(typeof DAY_OPTIONS)[number]>(30);
  const [refreshKey, setRefreshKey] = useState(0);
  const [data, setData] = useState<FunnelSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    void fetch(`/api/admin/posthog/2on1-funnel?days=${days}`, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            detail?: string;
          } | null;
          throw new Error(
            payload?.detail || `Funnel request failed (${response.status})`,
          );
        }
        return (await response.json()) as FunnelSummary;
      })
      .then(setData)
      .catch((fetchError: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          fetchError instanceof Error
            ? fetchError.message
            : "Could not load the conversion funnel.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [days, refreshKey]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="border-b border-border-soft bg-surface-muted/50 px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              Jacob &amp; Nuno · 2:1
            </p>
            <h2
              className="mt-1 text-xl font-bold text-text-primary sm:text-2xl"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Landing page conversion funnel
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Live view of{" "}
              <code className="rounded bg-black/20 px-1.5 py-0.5 text-xs text-text-primary">
                {LANDING_PATH}
              </code>
              : page views → contact → checkout → free trial → signed up. “Join
              now” is an intent signal (not a hard gate).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {DAY_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  setDays(option);
                }}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  option === days
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border-soft bg-surface-raised text-text-secondary hover:text-text-primary"
                }`}
              >
                {option}d
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                setRefreshKey((value) => value + 1);
              }}
              disabled={loading}
              className="rounded-full border border-border-soft bg-surface-raised px-3 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary disabled:opacity-50"
            >
              Refresh
            </button>
            {projectUrl && isHttpsUrl(projectUrl) ? (
              <a
                href={projectUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="rounded-full border border-border-soft bg-surface-raised px-3 py-1.5 text-xs font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary"
              >
                Open in PostHog
              </a>
            ) : null}
          </div>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {error}
          </div>
        ) : null}

        {!error && data && !data.configured ? (
          <div className="rounded-xl border border-amber-400/25 bg-amber-400/10 p-4">
            <p className="font-semibold text-amber-200">
              Connect the server read key to populate this funnel
            </p>
            <p className="mt-1 text-sm text-text-secondary">
              Add the missing API environment variable
              {data.missing_config.length === 1 ? "" : "s"} below. The personal
              key stays server-only.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {data.missing_config.map((name) => (
                <code
                  key={name}
                  className="rounded-md border border-amber-400/20 bg-black/20 px-2 py-1 text-xs text-amber-100"
                >
                  {name}
                </code>
              ))}
            </div>
          </div>
        ) : null}

        {!error && (data?.configured || loading) ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Page views (people)" value={data?.totals.views ?? 0} />
              <Metric
                label="Free trials started"
                value={data?.totals.trials_started ?? 0}
              />
              <Metric label="Signed up" value={data?.totals.signed_up ?? 0} />
              <Metric
                label="View → trial"
                value={data?.totals.view_to_trial_pct ?? 0}
                suffix="%"
              />
            </div>

            <div className="mt-6 space-y-3">
              {loading && !data ? (
                <p className="px-1 py-8 text-center text-sm text-text-muted">
                  Loading funnel…
                </p>
              ) : null}
              {(data?.steps ?? []).map((step, index) => {
                const steps = data?.steps ?? [];
                // A step with zero people while a later step has data means the
                // event is newly instrumented and still backfilling — not broken.
                const laterMax = steps
                  .slice(index + 1)
                  .reduce((max, s) => Math.max(max, s.people), 0);
                const collecting = step.people === 0 && laterMax > 0;
                return (
                  <div
                    key={step.event}
                    className="rounded-xl border border-border-soft bg-surface/40 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-surface-muted text-xs font-bold text-text-muted">
                          {index + 1}
                        </span>
                        <span className="text-sm font-semibold text-text-primary">
                          {step.label}
                        </span>
                        {step.kind === "intent" ? (
                          <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                            Intent · not a gate
                          </span>
                        ) : null}
                        {collecting ? (
                          <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                            New · collecting
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-4 text-sm">
                        <span className="font-bold text-text-primary">
                          {step.people.toLocaleString()}
                          <span className="ml-1 text-xs font-normal text-text-muted">
                            people
                          </span>
                        </span>
                        <span className="w-16 text-right text-xs text-text-muted">
                          {step.events.toLocaleString()} events
                        </span>
                      </div>
                    </div>
                    <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${Math.min(step.conversion_from_top, 100)}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-text-muted">
                      <span>{step.conversion_from_top}% of views</span>
                      {collecting ? (
                        <span className="text-sky-300">Tracking just started</span>
                      ) : step.kind === "intent" ? (
                        <span>Intent signal · {step.conversion_from_top}% of views</span>
                      ) : index > 0 ? (
                        <span
                          className={
                            step.conversion_from_prev < 40 ? "text-amber-300" : undefined
                          }
                        >
                          {step.conversion_from_prev}% from previous step
                        </span>
                      ) : (
                        <span>Top of funnel</span>
                      )}
                    </div>
                  </div>
                );
              })}
              {!loading && data && data.steps.length === 0 ? (
                <p className="px-1 py-8 text-center text-sm text-text-muted">
                  No funnel events captured in the last {days} days yet.
                </p>
              ) : null}
            </div>

            {(data?.recent_trials?.length ?? 0) > 0 ? (
              <div className="mt-8">
                <h3 className="text-sm font-semibold text-text-primary">
                  Who started a free trial
                </h3>
                <p className="mt-1 text-xs text-text-muted">
                  Most recent trial starts from this landing page. Email/name
                  appear after contact identify merges the person.
                </p>
                <div className="mt-3 overflow-hidden rounded-xl border border-border-soft">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-surface-muted/60 text-xs uppercase tracking-wide text-text-muted">
                      <tr>
                        <th className="px-3 py-2 font-semibold">When</th>
                        <th className="px-3 py-2 font-semibold">Name</th>
                        <th className="px-3 py-2 font-semibold">Email</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data?.recent_trials ?? []).map((row, index) => (
                        <tr
                          key={`${row.distinct_id ?? "row"}-${index}`}
                          className="border-t border-border-soft"
                        >
                          <td className="px-3 py-2 text-text-secondary">
                            {formatDate(row.at)}
                          </td>
                          <td className="px-3 py-2 text-text-primary">
                            {row.name || "—"}
                          </td>
                          <td className="px-3 py-2 text-text-primary">
                            {row.email || (
                              <span className="text-text-muted">
                                {row.distinct_id
                                  ? `${row.distinct_id.slice(0, 8)}…`
                                  : "—"}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {data?.configured ? (
              <p className="mt-4 text-xs text-text-muted">
                Refreshed {formatDate(data.generated_at)} · attribution source{" "}
                <code className="rounded bg-black/20 px-1 py-0.5">{data.source}</code>
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
