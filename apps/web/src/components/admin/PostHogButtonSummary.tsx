"use client";

import { useEffect, useState } from "react";

import { isHttpsUrl } from "@/lib/embedUrl";
import { parseFastApiDetail } from "@/lib/parseFastApiDetail";

interface ButtonTapRow {
  button: string;
  screen: string;
  taps: number;
  unique_users: number;
  last_tapped_at: string | null;
}

interface ButtonTapSummary {
  configured: boolean;
  days: number;
  generated_at: string;
  truncated: boolean;
  totals: {
    taps: number;
    unique_users: number;
    buttons: number;
  };
  rows: ButtonTapRow[];
  missing_config: string[];
}

const DAY_OPTIONS = [7, 30, 90] as const;

function formatDate(value: string | null): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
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
}: {
  label: string;
  value: number;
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
      </p>
    </div>
  );
}

export function PostHogButtonSummary({
  projectUrl,
}: {
  projectUrl: string | null;
}) {
  const [days, setDays] = useState<(typeof DAY_OPTIONS)[number]>(30);
  const [refreshKey, setRefreshKey] = useState(0);
  const [data, setData] = useState<ButtonTapSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 45_000);
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const response = await fetch(`/api/admin/posthog/buttons?days=${days}&limit=150`, {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new Error(
            parseFastApiDetail(detail, `PostHog summary failed (${response.status})`),
          );
        }
        const payload = (await response.json()) as ButtonTapSummary;
        if (!controller.signal.aborted) {
          setData(payload);
        }
      } catch (fetchError: unknown) {
        if (controller.signal.aborted) {
          if (timedOut) {
            setError("Button tap analytics timed out. Try a shorter window or refresh.");
          }
          return;
        }
        setError(
          fetchError instanceof Error
            ? fetchError.message
            : "Could not load button analytics.",
        );
      } finally {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted || timedOut) {
          setLoading(false);
        }
      }
    })();

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [days, refreshKey]);

  return (
    <section
      id="data-posthog"
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="border-b border-border-soft bg-surface-muted/50 px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              PostHog
            </p>
            <h2
              className="mt-1 text-xl font-bold text-text-primary sm:text-2xl"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Button taps
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Every captured app button and touch, grouped by label and screen.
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
              Connect the server read key to populate this table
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
            <div className="grid gap-3 sm:grid-cols-3">
              <Metric label="Total taps" value={data?.totals.taps ?? 0} />
              <Metric label="Unique users" value={data?.totals.unique_users ?? 0} />
              <Metric label="Button + screen pairs" value={data?.totals.buttons ?? 0} />
            </div>

            <div className="mt-5 overflow-x-auto rounded-xl border border-border-soft">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead className="bg-surface-muted/70 text-xs uppercase tracking-[0.12em] text-text-muted">
                  <tr>
                    <th className="w-12 px-4 py-3 font-semibold">#</th>
                    <th className="px-4 py-3 font-semibold">Button</th>
                    <th className="px-4 py-3 font-semibold">Screen</th>
                    <th className="px-4 py-3 text-right font-semibold">Taps</th>
                    <th className="px-4 py-3 text-right font-semibold">Users</th>
                    <th className="px-4 py-3 text-right font-semibold">Last tap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-soft">
                  {data?.rows.map((row, index) => (
                    <tr
                      key={`${row.button}:${row.screen}`}
                      className="bg-surface/30 text-sm transition hover:bg-surface-muted/40"
                    >
                      <td className="px-4 py-3 text-text-muted">{index + 1}</td>
                      <td className="max-w-[320px] px-4 py-3 font-semibold text-text-primary">
                        <span className="block truncate" title={row.button}>
                          {row.button}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-text-secondary">{row.screen}</td>
                      <td className="px-4 py-3 text-right font-semibold text-text-primary">
                        {row.taps.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right text-text-secondary">
                        {row.unique_users.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-text-muted">
                        {formatDate(row.last_tapped_at)}
                      </td>
                    </tr>
                  ))}
                  {!loading && data?.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-sm text-text-muted"
                      >
                        No button taps captured in the last {days} days yet.
                      </td>
                    </tr>
                  ) : null}
                  {loading && !data ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-sm text-text-muted"
                      >
                        Loading button taps…
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            {data?.truncated ? (
              <p className="mt-3 text-xs text-amber-300">
                Showing a summary of the latest 5,000 taps in this date range.
              </p>
            ) : null}
            {data?.configured ? (
              <p className="mt-3 text-xs text-text-muted">
                Refreshed {formatDate(data.generated_at)}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
