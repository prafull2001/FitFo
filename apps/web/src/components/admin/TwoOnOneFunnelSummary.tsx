"use client";

import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { isTestCoach, type CoachSummary } from "@/components/admin/coachAdminShared";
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

interface DropoffRow {
  id?: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  apply_stage: string;
  audience_quiz?: Record<string, string> | null;
  created_at: string | null;
  kind?: string;
}

interface FunnelSummary {
  configured: boolean;
  days: number;
  source: string;
  generated_at: string;
  steps: FunnelStep[];
  recent_trials?: RecentTrial[];
  dropoffs?: {
    rows: DropoffRow[];
    totals: { dropped: number };
    by_stage?: Record<string, number>;
  };
  totals: {
    views: number;
    trials_started: number;
    signed_up?: number;
    view_to_trial_pct: number;
  };
  missing_config: string[];
}

const DAY_OPTIONS = [7, 30, 90] as const;
const JN_SOURCE = "jacob-and-nuno";
const STAGE_ORDER = [
  "basics",
  "struggle",
  "why",
  "commitment",
  "quiz",
  "contact",
  "plan",
  "checkout",
] as const;

type FunnelTab = {
  id: string;
  label: string;
  source: string;
  landingPath: string;
};

function chipClass(active: boolean): string {
  return [
    "rounded-full px-3 py-1.5 text-xs font-semibold transition cursor-pointer select-none",
    active
      ? "bg-primary-soft text-primary-soft-text border border-primary-bright/40"
      : "bg-surface-muted text-text-secondary border border-border hover:border-border-soft hover:text-text-primary",
  ].join(" ");
}

function matchesPersonSearch(
  query: string,
  fields: Array<string | null | undefined>,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((field) => (field || "").toLowerCase().includes(q));
}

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

function stageLabel(stage: string): string {
  const map: Record<string, string> = {
    basics: "Basics",
    struggle: "Struggle",
    why: "Why",
    commitment: "Commitment",
    quiz: "Quiz",
    contact: "Contact",
    plan: "Plan",
    checkout: "Checkout (no pay)",
    paid: "Paid",
  };
  return map[stage] || stage;
}

function quizSummary(quiz: Record<string, string> | null | undefined): string {
  if (!quiz || typeof quiz !== "object") return "—";
  const parts: string[] = [];
  if (quiz.why) parts.push(`Why: ${quiz.why}`);
  if (quiz.struggle) parts.push(`Struggle: ${quiz.struggle}`);
  if (quiz.commitment) parts.push(`Commit: ${quiz.commitment}`);
  if (quiz.tier) parts.push(`Tier: ${quiz.tier}`);
  if (quiz.goal) parts.push(`Goal: ${quiz.goal}`);
  if (quiz.frequency) parts.push(`Train: ${quiz.frequency}`);
  if (quiz.experience) parts.push(`Exp: ${quiz.experience}`);
  if (quiz.age) parts.push(`Age: ${quiz.age}`);
  return parts.length ? parts.join(" · ") : "—";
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
  const [activeSource, setActiveSource] = useState(JN_SOURCE);
  const [tabs, setTabs] = useState<FunnelTab[]>([
    {
      id: JN_SOURCE,
      label: "JN Coaching",
      source: JN_SOURCE,
      landingPath: "/coaching/jacob-and-nuno",
    },
  ]);
  const [data, setData] = useState<FunnelSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dropoffStage, setDropoffStage] = useState<string>("all");
  const [dropoffSearch, setDropoffSearch] = useState("");
  const [trialSearch, setTrialSearch] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/coaching/coaches", {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return [] as CoachSummary[];
        const payload = (await response.json()) as { coaches?: CoachSummary[] } | CoachSummary[];
        return Array.isArray(payload) ? payload : payload.coaches ?? [];
      })
      .then((coaches) => {
        const creatorTabs = coaches
          .filter((c) => c.active !== false && c.handle?.trim() && !isTestCoach(c))
          .sort((a, b) =>
            (a.brand_name || a.name || a.handle || "").localeCompare(
              b.brand_name || b.name || b.handle || "",
            ),
          )
          .map((c) => {
            const handle = c.handle!.trim().toLowerCase();
            return {
              id: handle,
              label: c.brand_name?.trim() || c.name?.trim() || handle,
              source: handle,
              landingPath: `/${handle}`,
            } satisfies FunnelTab;
          });
        setTabs([
          {
            id: JN_SOURCE,
            label: "JN Coaching",
            source: JN_SOURCE,
            landingPath: "/coaching/jacob-and-nuno",
          },
          ...creatorTabs,
        ]);
      })
      .catch(() => {
        /* keep JN tab only */
      });
    return () => controller.abort();
  }, []);

  const activeTab = useMemo(
    () => tabs.find((t) => t.source === activeSource) ?? tabs[0]!,
    [tabs, activeSource],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void fetch(
      `/api/admin/posthog/2on1-funnel?days=${days}&source=${encodeURIComponent(activeSource)}`,
      {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      },
    )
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
  }, [days, refreshKey, activeSource]);

  useEffect(() => {
    setDropoffStage("all");
    setDropoffSearch("");
    setTrialSearch("");
  }, [activeSource, days]);

  const dropoffs = data?.dropoffs?.rows ?? [];
  const droppedCount = data?.dropoffs?.totals.dropped ?? dropoffs.length;
  const byStage = data?.dropoffs?.by_stage ?? {};

  const stageFilters = useMemo(() => {
    const known = STAGE_ORDER.filter((stage) => (byStage[stage] ?? 0) > 0);
    const extras = Object.keys(byStage)
      .filter((stage) => !STAGE_ORDER.includes(stage as (typeof STAGE_ORDER)[number]))
      .filter((stage) => (byStage[stage] ?? 0) > 0)
      .sort();
    return [...known, ...extras];
  }, [byStage]);

  const filteredDropoffs = useMemo(() => {
    return dropoffs.filter((row) => {
      if (dropoffStage !== "all" && row.apply_stage !== dropoffStage) return false;
      return matchesPersonSearch(dropoffSearch, [
        row.name,
        row.email,
        row.phone,
        quizSummary(row.audience_quiz),
      ]);
    });
  }, [dropoffs, dropoffStage, dropoffSearch]);

  const filteredTrials = useMemo(() => {
    const rows = data?.recent_trials ?? [];
    return rows.filter((row) =>
      matchesPersonSearch(trialSearch, [row.name, row.email, row.distinct_id]),
    );
  }, [data?.recent_trials, trialSearch]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="border-b border-border-soft bg-surface-muted/50 px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              Creator funnels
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
                {activeTab.landingPath}
              </code>
              : views → apply → contact → application → checkout → trial → signed
              up. Drop-offs below include people who never paid.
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

        <div className="mt-4 flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveSource(tab.source);
                setLoading(true);
                setError(null);
              }}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                tab.source === activeSource
                  ? "border-primary bg-primary text-white"
                  : "border-border-soft bg-surface-raised text-text-secondary hover:text-text-primary"
              }`}
            >
              {tab.label}
            </button>
          ))}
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
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Metric label="Page views (people)" value={data?.totals.views ?? 0} />
              <Metric label="Dropped before pay" value={droppedCount} />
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

            <div className="mt-8">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    Dropped off before payment
                  </h3>
                  <p className="mt-1 text-xs text-text-muted">
                    Soft-captured applicants with name, contact, quiz answers, and
                    the last step they reached.
                  </p>
                </div>
                <p className="text-xs text-text-muted">
                  {filteredDropoffs.length === droppedCount
                    ? `${droppedCount} in the last ${days} days`
                    : `Showing ${filteredDropoffs.length} of ${droppedCount}`}
                </p>
              </div>

              <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div
                  className="flex flex-wrap gap-1.5"
                  role="tablist"
                  aria-label="Drop-off stage filter"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dropoffStage === "all"}
                    onClick={() => setDropoffStage("all")}
                    className={chipClass(dropoffStage === "all")}
                  >
                    All
                    <span className="ml-1.5 tabular-nums opacity-70">{droppedCount}</span>
                  </button>
                  {stageFilters.map((stage) => (
                    <button
                      key={stage}
                      type="button"
                      role="tab"
                      aria-selected={dropoffStage === stage}
                      onClick={() => setDropoffStage(stage)}
                      className={chipClass(dropoffStage === stage)}
                    >
                      {stageLabel(stage)}
                      <span className="ml-1.5 tabular-nums opacity-70">
                        {byStage[stage] ?? 0}
                      </span>
                    </button>
                  ))}
                </div>
                <label className="flex w-full items-center gap-2 rounded-lg border border-border-soft bg-surface-muted px-2.5 py-1.5 sm:max-w-xs">
                  <Search size={14} className="shrink-0 text-text-muted" aria-hidden />
                  <input
                    value={dropoffSearch}
                    onChange={(e) => setDropoffSearch(e.target.value)}
                    placeholder="Search name, email, phone…"
                    className="w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
                  />
                </label>
              </div>

              <div className="mt-3 overflow-hidden rounded-xl border border-border-soft">
                <table className="w-full text-left text-sm">
                  <thead className="bg-surface-muted/60 text-xs uppercase tracking-wide text-text-muted">
                    <tr>
                      <th className="px-3 py-2 font-semibold">When</th>
                      <th className="px-3 py-2 font-semibold">Name</th>
                      <th className="px-3 py-2 font-semibold">Contact</th>
                      <th className="px-3 py-2 font-semibold">Dropped at</th>
                      <th className="px-3 py-2 font-semibold">Answers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dropoffs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-3 py-6 text-center text-text-muted"
                        >
                          No unpaid applicants in this window yet.
                        </td>
                      </tr>
                    ) : filteredDropoffs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-3 py-6 text-center text-text-muted"
                        >
                          No drop-offs match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredDropoffs.map((row, index) => (
                        <tr
                          key={`${row.id ?? "drop"}-${index}`}
                          className="border-t border-border-soft align-top"
                        >
                          <td className="px-3 py-2 text-text-secondary whitespace-nowrap">
                            {formatDate(row.created_at)}
                          </td>
                          <td className="px-3 py-2 text-text-primary">
                            {row.name || "—"}
                          </td>
                          <td className="px-3 py-2 text-text-primary">
                            <div>{row.email || "—"}</div>
                            <div className="text-xs text-text-muted">{row.phone || ""}</div>
                          </td>
                          <td className="px-3 py-2">
                            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                              {stageLabel(row.apply_stage)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-text-secondary max-w-[280px]">
                            {quizSummary(row.audience_quiz)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {(data?.recent_trials?.length ?? 0) > 0 ? (
              <div className="mt-8">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-text-primary">
                      Who started a free trial
                    </h3>
                    <p className="mt-1 text-xs text-text-muted">
                      Identified buyers only — each row has both a name and email.
                    </p>
                  </div>
                  <p className="text-xs text-text-muted">
                    {filteredTrials.length === (data?.recent_trials?.length ?? 0)
                      ? `${data?.recent_trials?.length ?? 0} identified`
                      : `Showing ${filteredTrials.length} of ${data?.recent_trials?.length ?? 0}`}
                  </p>
                </div>

                <div className="mt-3 flex justify-end">
                  <label className="flex w-full items-center gap-2 rounded-lg border border-border-soft bg-surface-muted px-2.5 py-1.5 sm:max-w-xs">
                    <Search size={14} className="shrink-0 text-text-muted" aria-hidden />
                    <input
                      value={trialSearch}
                      onChange={(e) => setTrialSearch(e.target.value)}
                      placeholder="Search name or email…"
                      className="w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
                    />
                  </label>
                </div>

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
                      {filteredTrials.length === 0 ? (
                        <tr>
                          <td
                            colSpan={3}
                            className="px-3 py-6 text-center text-text-muted"
                          >
                            No trials match this search.
                          </td>
                        </tr>
                      ) : (
                        filteredTrials.map((row, index) => (
                          <tr
                            key={`${row.distinct_id ?? "row"}-${index}`}
                            className="border-t border-border-soft"
                          >
                            <td className="px-3 py-2 text-text-secondary">
                              {formatDate(row.at)}
                            </td>
                            <td className="px-3 py-2 text-text-primary">
                              {row.name}
                            </td>
                            <td className="px-3 py-2 text-text-primary">
                              {row.email}
                            </td>
                          </tr>
                        ))
                      )}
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
