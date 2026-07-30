"use client";
import { formatBoardWindowPhrase } from "@/components/admin/board/boardWindow";

import Link from "next/link";
import { useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import {
  BoardSection,
  Badge,
  Callout,
  DataTable,
  Funnel,
  Kpi,
  RankedBars,
  SectionBody,
  SubHead,
  TileGrid,
  delta,
  fmtDuration,
  fmtMoney,
  fmtNum,
  fmtPct,
  type Column,
  type Tone,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ──────────────────────────────── payload types ───────────────────────────── */

interface CoachRow {
  coach_id: string;
  coach_name: string | null;
  handle: string | null;
  active: boolean | null;
  active_clients: number;
  new_clients_window: number | null;
  churned_clients_window: number | null;
  retention_rate_pct: number | null;
  mrr_cents: number | null;
  gmv_cents: number;
  arpu_cents: number | null;
  median_response_seconds: number | null;
  pct_answered_24h: number | null;
  checkins_submitted_window: number | null;
  checkins_reviewed_window: number | null;
  checkins_reviewed_rate_pct: number | null;
  programs_assigned_window: number | null;
  programs_on_time_pct: number | null;
  adherence_avg_pct: number | null;
  workout_completion_rate_pct: number | null;
  testimonials_submitted_window: number | null;
  testimonials_published_window: number | null;
  payout_owed_cents: number | null;
  payout_paid_cents_window: number | null;
  delivery_health_score: number | null;
}

interface AtRiskRow {
  client_id: string;
  coach_id: string;
  coach_name: string | null;
  client_username: string | null;
  days_since_contact: number | null;
}

interface RankedRow {
  label: string;
  value: number;
  sub?: string | null;
}

interface CompanyStats {
  total_coaches?: number;
  active_coaches?: number;
  coaches_zero_clients?: number;
  prior_coaches_zero_clients?: number;
  active_coaching_clients?: number;
  prior_active_coaching_clients?: number;
  new_clients_total?: number;
  prior_new_clients_total?: number;
  churned_clients_total?: number;
  prior_churned_clients_total?: number;
  coaching_mrr_cents?: number;
  prior_coaching_mrr_cents?: number;
  client_churn_rate_pct?: number | null;
  prior_client_churn_rate_pct?: number | null;
  median_clients_per_coach?: number | null;
  prior_median_clients_per_coach?: number | null;
  median_response_seconds?: number | null;
  prior_median_response_seconds?: number | null;
}

interface FunnelStats {
  applications_total?: number;
  approved_total?: number;
  onboarded_total?: number;
  first_client_total?: number;
  first_payout_total?: number;
}

interface ClientHealthStats {
  clients_no_intake?: number;
  clients_no_program?: number;
  clients_at_risk_total?: number;
}

interface AiAssistStats {
  legacy_program_generations_window?: number;
  v2_runs_window?: number;
  v2_runs_completed_window?: number;
  v2_runs_failed_window?: number;
  v2_failure_rate_pct?: number | null;
  automation_runs_window?: number;
  automation_runs_failed_window?: number;
  automation_failure_rate_pct?: number | null;
  ai_coach_sessions_window?: number;
  ai_coach_messages_window?: number;
}

interface CoachingBoardPayload {
  available: boolean;
  degraded?: boolean;
  degraded_reason?: string;
  unavailable_reason?: string;
  days?: number;
  /** False => coaching_tier_configs is absent (036's PARKED block), so tier pricing fell back to a flat rate. */
  tier_pricing_available?: boolean | null;
  /** False => coaching_clients.tier_changed_at is absent, so churn timing is unmeasurable (reads 0, not "no churn"). */
  client_churn_timing_available?: boolean | null;
  company?: CompanyStats;
  funnel?: FunnelStats;
  client_health?: ClientHealthStats;
  ai_assist?: AiAssistStats;
  tool_usage?: RankedRow[];
  leaderboard_revenue?: RankedRow[];
  leaderboard_quality?: RankedRow[];
  coach_table?: CoachRow[];
  coach_table_total?: number;
  coaches_index?: Array<{
    coach_id: string;
    coach_name: string | null;
    handle: string | null;
    active: boolean | null;
    active_clients: number;
  }>;
  excludes_platform_coach?: boolean;
  at_risk_clients?: AtRiskRow[];
}

/* ──────────────────────────────── constants & helpers ───────────────────────────── */

const RESPONSE_LATENCY_DEFINITION =
  "Within each coach<->client direct chat thread, find every maximal run of consecutive client messages with no coach reply in between. Latency = time from the FIRST client message in that run to the coach's next message. Threads with no reply yet are excluded here (see the at-risk contact list instead).";

function scoreTone(score: number | null | undefined): Tone {
  if (score === null || score === undefined || !Number.isFinite(score)) return "neutral";
  if (score >= 70) return "good";
  if (score >= 40) return "warn";
  return "bad";
}

function latencyTone(seconds: number | null | undefined): Tone {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "neutral";
  if (seconds <= 4 * 3600) return "good";
  if (seconds <= 24 * 3600) return "warn";
  return "bad";
}

function contactTone(days: number | null | undefined): Tone {
  if (days === null || days === undefined) return "bad"; // never contacted
  if (days >= 14) return "bad";
  if (days >= 7) return "warn";
  return "good";
}

/* ──────────────────────────────── columns ───────────────────────────── */

const COACH_COLUMNS: Array<Column<CoachRow>> = [
  {
    key: "coach",
    header: "Coach",
    render: (r) => (
      <div className="min-w-[160px]">
        <p className="font-medium text-text-primary">{r.coach_name ?? "Unknown"}</p>
        <p className="text-xs text-text-muted">{r.handle ? `@${r.handle}` : "—"}</p>
      </div>
    ),
    sortValue: (r) => r.coach_name ?? "",
  },
  {
    key: "active_clients",
    header: "Active",
    align: "right",
    render: (r) => fmtNum(r.active_clients),
    sortValue: (r) => r.active_clients,
  },
  {
    key: "new_clients",
    header: "New",
    align: "right",
    render: (r) => fmtNum(r.new_clients_window),
    sortValue: (r) => r.new_clients_window ?? -1,
  },
  {
    key: "churned_clients",
    header: "Churned",
    align: "right",
    render: (r) => fmtNum(r.churned_clients_window),
    sortValue: (r) => r.churned_clients_window ?? -1,
  },
  {
    key: "retention",
    header: "Retention",
    align: "right",
    render: (r) => fmtPct(r.retention_rate_pct),
    sortValue: (r) => r.retention_rate_pct ?? -1,
  },
  {
    key: "mrr",
    header: "MRR",
    align: "right",
    render: (r) => fmtMoney(r.mrr_cents, { cents: true }),
    sortValue: (r) => r.mrr_cents ?? -1,
  },
  {
    key: "gmv",
    header: "GMV (window)",
    align: "right",
    render: (r) => fmtMoney(r.gmv_cents, { cents: true }),
    sortValue: (r) => r.gmv_cents,
  },
  {
    key: "arpu",
    header: "ARPU",
    align: "right",
    render: (r) => fmtMoney(r.arpu_cents, { cents: true }),
    sortValue: (r) => r.arpu_cents ?? -1,
  },
  {
    key: "response_latency",
    header: "Median response",
    align: "right",
    render: (r) => (
      <span className="inline-flex items-center gap-1.5">
        {fmtDuration(r.median_response_seconds)}
        <Badge tone={latencyTone(r.median_response_seconds)}>
          {r.median_response_seconds === null || r.median_response_seconds === undefined ? "n/a" : "•"}
        </Badge>
      </span>
    ),
    sortValue: (r) => r.median_response_seconds ?? Number.MAX_SAFE_INTEGER,
  },
  {
    key: "answered_24h",
    header: "% <24h",
    align: "right",
    render: (r) => fmtPct(r.pct_answered_24h),
    sortValue: (r) => r.pct_answered_24h ?? -1,
  },
  {
    key: "checkins",
    header: "Check-ins R/S",
    align: "right",
    render: (r) => `${fmtNum(r.checkins_reviewed_window)}/${fmtNum(r.checkins_submitted_window)}`,
    sortValue: (r) => r.checkins_reviewed_rate_pct ?? -1,
  },
  {
    key: "programs_on_time",
    header: "Programs on-time",
    align: "right",
    render: (r) => fmtPct(r.programs_on_time_pct),
    sortValue: (r) => r.programs_on_time_pct ?? -1,
  },
  {
    key: "adherence",
    header: "Adherence avg",
    align: "right",
    render: (r) => fmtPct(r.adherence_avg_pct),
    sortValue: (r) => r.adherence_avg_pct ?? -1,
  },
  {
    key: "completion",
    header: "Workout completion",
    align: "right",
    render: (r) => fmtPct(r.workout_completion_rate_pct),
    sortValue: (r) => r.workout_completion_rate_pct ?? -1,
  },
  {
    key: "testimonials",
    header: "Testimonials pub/sub",
    align: "right",
    render: (r) =>
      `${fmtNum(r.testimonials_published_window)}/${fmtNum(r.testimonials_submitted_window)}`,
    sortValue: (r) => r.testimonials_published_window ?? -1,
  },
  {
    key: "payout_owed",
    header: "Owed now",
    align: "right",
    render: (r) => fmtMoney(r.payout_owed_cents, { cents: true }),
    sortValue: (r) => r.payout_owed_cents ?? -1,
  },
  {
    key: "payout_paid",
    header: "Paid (window)",
    align: "right",
    render: (r) => fmtMoney(r.payout_paid_cents_window, { cents: true }),
    sortValue: (r) => r.payout_paid_cents_window ?? -1,
  },
  {
    key: "delivery_health",
    header: "Delivery health",
    align: "right",
    render: (r) => (
      <span className="inline-flex items-center gap-1.5">
        <span className="tabular-nums">{r.delivery_health_score ?? "—"}</span>
        <Badge tone={scoreTone(r.delivery_health_score)}>
          {r.delivery_health_score === null || r.delivery_health_score === undefined
            ? "n/a"
            : r.delivery_health_score >= 70
              ? "good"
              : r.delivery_health_score >= 40
                ? "watch"
                : "risk"}
        </Badge>
      </span>
    ),
    sortValue: (r) => r.delivery_health_score ?? -1,
  },
];

const AT_RISK_COLUMNS: Array<Column<AtRiskRow>> = [
  {
    key: "coach",
    header: "Coach",
    render: (r) => r.coach_name ?? "Unknown",
    sortValue: (r) => r.coach_name ?? "",
  },
  {
    key: "client",
    header: "Client",
    render: (r) => (r.client_username ? `@${r.client_username}` : r.client_id.slice(0, 8)),
    sortValue: (r) => r.client_username ?? r.client_id,
  },
  {
    key: "last_contact",
    header: "Last coach contact",
    align: "right",
    render: (r) => (
      <span className="inline-flex items-center gap-1.5">
        {r.days_since_contact === null || r.days_since_contact === undefined
          ? "Never"
          : `${fmtNum(r.days_since_contact)}d ago`}
        <Badge tone={contactTone(r.days_since_contact)}>
          {r.days_since_contact === null || r.days_since_contact === undefined
            ? "never"
            : r.days_since_contact >= 14
              ? "cold"
              : "watch"}
        </Badge>
      </span>
    ),
    sortValue: (r) => r.days_since_contact ?? Number.MAX_SAFE_INTEGER,
  },
];

/* ──────────────────────────────── component ───────────────────────────── */

export function CoachingSection({ days }: { days: number }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedCoachId = searchParams.get("coach")?.trim() ?? "";

  const { data, loading, error, reload } = useBoardSection<CoachingBoardPayload>("coaching", { days });

  const company = data?.company ?? {};
  const funnel = data?.funnel ?? {};
  const clientHealth = data?.client_health ?? {};
  const aiAssist = data?.ai_assist ?? {};
  const toolUsage = data?.tool_usage ?? [];
  const leaderboardRevenue = data?.leaderboard_revenue ?? [];
  const leaderboardQuality = data?.leaderboard_quality ?? [];
  const coachTable = data?.coach_table ?? [];
  const coachesIndex =
    data?.coaches_index ??
    coachTable.map((row) => ({
      coach_id: row.coach_id,
      coach_name: row.coach_name,
      handle: row.handle,
      active: row.active,
      active_clients: row.active_clients,
    }));

  const selectedCoach = useMemo(
    () => coachTable.find((row) => row.coach_id === selectedCoachId) ?? null,
    [coachTable, selectedCoachId],
  );

  const visibleCoachTable = useMemo(
    () =>
      selectedCoachId
        ? coachTable.filter((row) => row.coach_id === selectedCoachId)
        : coachTable,
    [coachTable, selectedCoachId],
  );

  const atRiskClients = useMemo(() => {
    const rows = data?.at_risk_clients ?? [];
    if (!selectedCoachId) return rows;
    return rows.filter((row) => row.coach_id === selectedCoachId);
  }, [data?.at_risk_clients, selectedCoachId]);

  const setCoachFilter = (coachId: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("s", "coaching");
    if (coachId) params.set("coach", coachId);
    else params.delete("coach");
    router.replace(`?${params.toString()}`, { scroll: false });
  };

  const funnelSteps = [
    { label: "Applications", value: funnel.applications_total ?? 0 },
    { label: "Approved", value: funnel.approved_total ?? 0 },
    { label: "Onboarded", value: funnel.onboarded_total ?? 0 },
    { label: "First client", value: funnel.first_client_total ?? 0 },
    { label: "First payout", value: funnel.first_payout_total ?? 0 },
  ];

  return (
    <BoardSection
      id="board-coaching"
      title="Coaching operations"
      description={`Per-coach delivery, revenue, and responsiveness — ${formatBoardWindowPhrase(days)}. FitFo Pro (platform self-serve) is excluded from coach counts.`}
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel={data?.unavailable_reason ?? "Coaching board not available yet."}
      >
        {data?.degraded ? (
          <Callout tone="warn" title="Running in degraded mode">
            {data.degraded_reason ??
              "The full coaching-board migration hasn't been applied yet — showing a minimal per-coach table only."}
          </Callout>
        ) : null}

        {data?.tier_pricing_available === false ||
        data?.client_churn_timing_available === false ? (
          <Callout tone="warn" title="Two coaching metrics are structurally blind on this database">
            The multi-tier block of migration 036 is marked PARKED and has not been applied, so:
            {data?.tier_pricing_available === false ? (
              <>
                {" "}
                <strong>coaching_tier_configs</strong> is missing — per-coach MRR falls back to a
                flat per-tier price instead of each coach&apos;s real one.
              </>
            ) : null}
            {data?.client_churn_timing_available === false ? (
              <>
                {" "}
                <strong>coaching_clients.tier_changed_at</strong> is missing — there is no
                cancellation timestamp, so churned-client counts are shown blank rather than as a
                misleading 0.
              </>
            ) : null}
          </Callout>
        ) : null}

        <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border-soft bg-surface/40 p-4">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="board-coach-filter" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
              Coach focus
            </label>
            <select
              id="board-coach-filter"
              value={selectedCoachId}
              onChange={(event) => setCoachFilter(event.target.value)}
              className="mt-1.5 w-full max-w-md rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All coaches ({coachesIndex.length})</option>
              {coachesIndex.map((coach) => (
                <option key={coach.coach_id} value={coach.coach_id}>
                  {(coach.coach_name ?? "Unknown") +
                    (coach.handle ? ` (@${coach.handle})` : "") +
                    ` · ${coach.active_clients} active`}
                </option>
              ))}
            </select>
          </div>
          {selectedCoach ? (
            <Link
              href={`/admin/coaching/${encodeURIComponent(selectedCoach.coach_id)}`}
              className="text-sm font-semibold text-primary hover:underline"
            >
              Open {selectedCoach.coach_name ?? "coach"} admin →
            </Link>
          ) : (
            <Link href="/admin/coaching" className="text-sm font-semibold text-primary hover:underline">
              All coaches admin →
            </Link>
          )}
        </div>

        {data?.excludes_platform_coach ? (
          <Callout tone="neutral" title="FitFo Pro excluded">
            The platform FitFo Pro nutrition coach is self-serve app access, not a creator coaching
            business — it is omitted from coach counts, leaderboards, and the table below.
          </Callout>
        ) : null}

        {selectedCoach ? (
          <div>
            <SubHead
              title={selectedCoach.coach_name ?? "Coach"}
              hint={selectedCoach.handle ? `@${selectedCoach.handle}` : undefined}
            />
            <TileGrid cols={3}>
              <Kpi label="Active clients" value={fmtNum(selectedCoach.active_clients)} />
              <Kpi label="New (window)" value={fmtNum(selectedCoach.new_clients_window)} />
              <Kpi label="Churned (window)" value={fmtNum(selectedCoach.churned_clients_window)} higherIsBetter={false} />
              <Kpi label="MRR" value={fmtMoney(selectedCoach.mrr_cents, { cents: true })} />
              <Kpi label="GMV (window)" value={fmtMoney(selectedCoach.gmv_cents, { cents: true })} />
              <Kpi label="Median response" value={fmtDuration(selectedCoach.median_response_seconds)} higherIsBetter={false} />
              <Kpi label="Delivery health" value={selectedCoach.delivery_health_score ?? "—"} />
              <Kpi label="Adherence avg" value={fmtPct(selectedCoach.adherence_avg_pct)} />
              <Kpi label="Workout completion" value={fmtPct(selectedCoach.workout_completion_rate_pct)} />
            </TileGrid>
          </div>
        ) : null}

        {!selectedCoachId ? (
        <div>
          <SubHead title="Company headline" />
          <TileGrid cols={3}>
            <Kpi
              label="Active coaches"
              value={fmtNum(company.active_coaches)}
              sub={`${fmtNum(company.total_coaches)} total`}
              definition="Coaches with active = true on coaching_coaches, out of all creator coaches. FitFo Pro platform coach excluded."
            />
            <Kpi
              label="Coaches with 0 clients"
              value={fmtNum(company.coaches_zero_clients)}
              deltaPct={delta(company.coaches_zero_clients, company.prior_coaches_zero_clients)}
              higherIsBetter={false}
              definition="Active coaches with zero active coaching clients right now — onboarded but not yet delivering."
            />
            <Kpi
              label="Active coaching clients"
              value={fmtNum(company.active_coaching_clients)}
              deltaPct={delta(company.active_coaching_clients, company.prior_active_coaching_clients)}
              definition="Sum of active clients across every coach."
            />
            <Kpi
              label="New clients"
              value={fmtNum(company.new_clients_total)}
              deltaPct={delta(company.new_clients_total, company.prior_new_clients_total)}
              definition="Clients created in the selected window, across all coaches."
            />
            <Kpi
              label="Churned clients"
              value={
                data?.client_churn_timing_available === false
                  ? "—"
                  : fmtNum(company.churned_clients_total)
              }
              deltaPct={
                data?.client_churn_timing_available === false
                  ? undefined
                  : delta(company.churned_clients_total, company.prior_churned_clients_total)
              }
              higherIsBetter={false}
              sub={
                data?.client_churn_timing_available === false
                  ? "Not measurable on this deploy"
                  : undefined
              }
              definition={
                data?.client_churn_timing_available === false
                  ? "UNMEASURABLE: coaching_clients.tier_changed_at does not exist on this database (it ships with the PARKED multi-tier block of migration 036), so there is no timestamp for when a client cancelled. This reads as blank rather than 0 — a 0 here would look like nobody churned."
                  : "Clients whose status became cancelled in the selected window (tier_changed_at within window)."
              }
            />
            <Kpi
              label="Client churn rate"
              value={fmtPct(company.client_churn_rate_pct)}
              deltaPct={delta(company.client_churn_rate_pct, company.prior_client_churn_rate_pct)}
              higherIsBetter={false}
              definition="Churned clients this window / (active clients now + churned clients this window)."
            />
            <Kpi
              label="Coaching MRR"
              value={fmtMoney(company.coaching_mrr_cents, { cents: true, compact: true })}
              deltaPct={delta(company.coaching_mrr_cents, company.prior_coaching_mrr_cents)}
              definition="Sum across active paying clients of their tier's monthly price (coaching_tier_configs, falling back to the coach's group/1:1 defaults)."
            />
            <Kpi
              label="Median clients / coach"
              value={fmtNum(company.median_clients_per_coach)}
              deltaPct={delta(company.median_clients_per_coach, company.prior_median_clients_per_coach)}
              definition="Median active-client count across active coaches."
            />
            <Kpi
              label="Median first-response latency"
              value={fmtDuration(company.median_response_seconds)}
              deltaPct={delta(company.median_response_seconds, company.prior_median_response_seconds)}
              higherIsBetter={false}
              definition={RESPONSE_LATENCY_DEFINITION}
            />
          </TileGrid>
        </div>
        ) : null}

        {!selectedCoachId ? (
        <div>
          <SubHead title="Roster funnel" hint="All-time, not windowed." />
          <Funnel steps={funnelSteps} unit="coaches" />
        </div>
        ) : null}

        <div>
          <SubHead
            title={selectedCoachId ? "Coach metrics" : "Per-coach operating table"}
            hint={
              selectedCoachId
                ? "Focused view for the selected coach."
                : "Sort any column — try median response to see who's neglecting clients."
            }
          />
          <DataTable
            columns={COACH_COLUMNS}
            rows={visibleCoachTable}
            rowKey={(r) => r.coach_id}
            initialSort={{ key: "active_clients", dir: "desc" }}
            emptyLabel="No coaches found."
          />
          {!selectedCoachId &&
          typeof data?.coach_table_total === "number" &&
          data.coach_table_total > coachTable.length ? (
            <p className="mt-2 text-xs text-text-muted">{fmtNum(data.coach_table_total)} coaches total.</p>
          ) : null}
        </div>

        <div>
          <SubHead title="Client-side health" />
          <TileGrid cols={3}>
            <Kpi
              label="No coach contact 7+ days"
              value={fmtNum(clientHealth.clients_at_risk_total)}
              higherIsBetter={false}
              definition="Active clients whose coach has not sent a direct chat message in 7+ days (or never)."
            />
            <Kpi
              label="Never completed intake"
              value={fmtNum(clientHealth.clients_no_intake)}
              higherIsBetter={false}
              definition="Active clients with no row in coaching_intake_responses."
            />
            <Kpi
              label="No program assigned"
              value={fmtNum(clientHealth.clients_no_program)}
              higherIsBetter={false}
              definition="Active clients with no non-template row in coaching_programs."
            />
          </TileGrid>
          <div className="mt-4">
            <SubHead title="At-risk coaching relationships" hint="Direct intervention list." />
            <DataTable
              columns={AT_RISK_COLUMNS}
              rows={atRiskClients}
              rowKey={(r) => r.client_id}
              initialSort={{ key: "last_contact", dir: "desc" }}
              emptyLabel="No active clients are overdue for coach contact."
            />
          </div>
        </div>

        <div>
          <SubHead title="AI-assist load" hint="Automation volume and failure rate, not a % automated." />
          <Callout tone="neutral" title="Why there's no single '% automated' figure">
            coaching_programs carries no flag for how a program was generated, so a true automated-vs-human
            delivery split isn&apos;t derivable from this schema. The figures below are each system&apos;s own
            volume and failure rate.
          </Callout>
          <TileGrid cols={3}>
            <Kpi
              label="Legacy program generations"
              value={fmtNum(aiAssist.legacy_program_generations_window)}
              higherIsBetter={false}
              definition="Rows created in coaching_program_generations this window — a superseded pipeline, expected to be near zero. Rising is bad: it means traffic is still hitting the old path."
            />
            <Kpi
              label="Program Agent v2 runs"
              value={fmtNum(aiAssist.v2_runs_window)}
              sub={`${fmtNum(aiAssist.v2_runs_completed_window)} completed · ${fmtNum(aiAssist.v2_runs_failed_window)} failed`}
              definition="program_agent_v2_generation_runs started this window."
            />
            <Kpi
              label="v2 failure rate"
              value={fmtPct(aiAssist.v2_failure_rate_pct)}
              higherIsBetter={false}
              definition="Failed / (completed + failed) among Program Agent v2 runs this window."
            />
            <Kpi
              label="Automation runs"
              value={fmtNum(aiAssist.automation_runs_window)}
              sub={`${fmtNum(aiAssist.automation_runs_failed_window)} failed`}
              definition="coaching_automation_runs scheduled this window (nudges, outreach, follow-ups)."
            />
            <Kpi
              label="Automation failure rate"
              value={fmtPct(aiAssist.automation_failure_rate_pct)}
              higherIsBetter={false}
              definition="Failed / (sent + failed) among coaching_automation_runs this window."
            />
            <Kpi
              label="AI coach usage"
              value={fmtNum(aiAssist.ai_coach_sessions_window)}
              sub={`${fmtNum(aiAssist.ai_coach_messages_window)} messages`}
              definition="Distinct ai_coach_usage sessions touched this window — a general freemium AI-coach feature, not coach-specific."
            />
          </TileGrid>
        </div>

        <div>
          <SubHead title="Coach engagement with their own tools" hint="A near-zero bar is a build-or-kill decision." />
          <RankedBars
            rows={toolUsage.map((r) => ({ label: r.label, value: r.value }))}
            emptyLabel="No tool activity recorded in this window."
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <SubHead title="Leaderboard — revenue (GMV)" />
            <RankedBars
              rows={leaderboardRevenue.map((r) => ({ label: r.label, value: r.value, sub: r.sub ?? undefined }))}
              valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })}
              emptyLabel="No revenue recorded in this window."
            />
          </div>
          <div>
            <SubHead title="Leaderboard — delivery quality" hint="Deliberately a different ranking." />
            <RankedBars
              rows={leaderboardQuality.map((r) => ({ label: r.label, value: r.value, sub: r.sub ?? undefined }))}
              valueFormat={(v) => v.toFixed(1)}
              tone="good"
              emptyLabel="No coaches with active clients to rank."
            />
          </div>
        </div>

        {leaderboardRevenue.length > 0 && leaderboardQuality.length > 0 ? (
          <Callout tone="neutral" title="Why these two rankings diverge">
            Revenue rewards scale; delivery quality rewards responsiveness and follow-through. A coach can lead
            one list and trail the other — that gap is the finding, not a bug.
          </Callout>
        ) : null}
      </SectionBody>
    </BoardSection>
  );
}
