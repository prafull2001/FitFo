"use client";
import { formatBoardWindowComparison } from "@/components/admin/board/boardWindow";

/**
 * Reliability & developer punchlist.
 *
 * The only board section whose job is to produce a ranked work list rather
 * than a set of trends. Backed by app/services/board_reliability.py, which
 * calls the `board_reliability_metrics` SQL RPC (sql/222_board_reliability.sql)
 * for most blocks, but computes `version_adoption` and `migration_drift`
 * independently of that RPC so this page still tells a developer something
 * useful even when migration 222 itself hasn't been applied yet.
 */

import {
  Badge,
  BarSeries,
  BoardSection,
  Callout,
  DataTable,
  Funnel,
  Kpi,
  SectionBody,
  SubHead,
  TileGrid,
  Unavailable,
  delta,
  fmtDuration,
  fmtNum,
  fmtPct,
  type Column,
  type Tone,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ────────────────────────────── payload types ─────────────────────────── */

interface SeriesPointValue {
  label: string;
  value: number;
}

interface ApiSeriesPoint {
  label: string;
  requests: number;
  errors: number;
  error_rate: number | null;
}

interface TopError {
  error_type: string;
  message_sig: string;
  area: string;
  app_version: string;
  platform: string;
  occurrences: number;
  users_affected: number;
}

interface ErrorsByVersion {
  app_version: string;
  occurrences: number;
  users_affected: number;
}

interface ClientErrorsBlock {
  available: boolean;
  errors_total?: number;
  prior_errors_total?: number;
  errors_users_affected?: number;
  prior_errors_users_affected?: number;
  active_users_window?: number;
  prior_active_users_window?: number;
  crash_free_user_rate?: number | null;
  prior_crash_free_user_rate?: number | null;
  error_series?: SeriesPointValue[];
  top_errors?: TopError[];
  errors_by_version?: ErrorsByVersion[];
}

interface ApiHealthBlock {
  available: boolean;
  api_requests_total?: number;
  prior_api_requests_total?: number;
  api_server_errors_total?: number;
  prior_api_server_errors_total?: number;
  api_error_rate_pct?: number | null;
  prior_api_error_rate_pct?: number | null;
  api_health_series?: ApiSeriesPoint[];
  api_hours_with_data?: number;
  api_healthy_hours_pct?: number | null;
  prior_api_healthy_hours_pct?: number | null;
}

interface PushFunnelBlock {
  available: boolean;
  push_scheduled?: number;
  push_sent?: number;
  push_delivered?: number;
  push_opened?: number;
  prior_push_scheduled?: number;
  prior_push_sent?: number;
  prior_push_delivered?: number;
  prior_push_opened?: number;
  push_users_total?: number;
  push_users_with_token?: number;
  push_users_without_token_pct?: number | null;
}

interface JobHealthRow {
  queue: string;
  runs: number;
  failed: number;
  failure_rate_pct: number | null;
  median_duration_seconds: number | null;
  oldest_stuck_id: string | null;
  oldest_stuck_hours: number | null;
}

interface JobHealthBlock {
  available: boolean;
  jobs_runs_total?: number;
  jobs_failed_total?: number;
  jobs_failure_rate_pct?: number | null;
  prior_jobs_runs_total?: number;
  prior_jobs_failed_total?: number;
  prior_jobs_failure_rate_pct?: number | null;
  job_health?: JobHealthRow[];
}

interface WebhookHealthRow {
  provider: string;
  event_type: string;
  processed_count: number;
}

interface WebhookHealthBlock {
  available: boolean;
  webhook_processed_total?: number;
  prior_webhook_processed_total?: number;
  webhook_health?: WebhookHealthRow[];
}

interface VersionAdoptionRow {
  app_version: string;
  platform: string;
  users: number;
  error_occurrences: number;
  error_users_affected: number;
}

interface VersionAdoptionBlock {
  available: boolean;
  days?: number;
  total_active_users?: number;
  newest_version?: string | null;
  newest_version_users?: number;
  newest_version_adoption?: number | null;
  versions?: VersionAdoptionRow[];
  flagged_versions?: VersionAdoptionRow[];
}

interface MigrationDriftRow {
  migration: number;
  filename: string;
  marker_kind: string;
  marker_name: string;
}

interface MigrationDriftBlock {
  available: boolean;
  checked?: number;
  inconclusive?: number;
  unapplied?: MigrationDriftRow[];
  unapplied_count?: number;
  reason?: string;
}

interface DataQualityGap {
  area: string;
  gap: string;
  why: string;
  fix: string;
}

type Severity = "critical" | "high" | "medium" | "low";

interface PunchlistRow {
  severity: Severity;
  area: string;
  finding: string;
  action: string;
  evidence_count: number;
}

interface ReliabilityPayload {
  available: boolean;
  unavailable_reason?: string;
  days: number;
  source?: string;
  metrics_degraded?: boolean;
  metrics_degraded_reason?: string | null;
  client_errors: ClientErrorsBlock;
  api_health: ApiHealthBlock;
  push_funnel: PushFunnelBlock;
  job_health: JobHealthBlock;
  webhook_health: WebhookHealthBlock;
  version_adoption: VersionAdoptionBlock;
  migration_drift: MigrationDriftBlock;
  data_quality_gaps: DataQualityGap[];
  punchlist: PunchlistRow[];
  ranking_formula: string;
}

/* ────────────────────────────── small helpers ─────────────────────────── */

const SEVERITY_TONE: Record<Severity, Tone> = {
  critical: "bad",
  high: "bad",
  medium: "warn",
  low: "neutral",
};

function severityBadge(severity: Severity) {
  return <Badge tone={SEVERITY_TONE[severity]}>{severity.toUpperCase()}</Badge>;
}

function rowKeyOf(prefix: string) {
  return (row: unknown, index: number) => `${prefix}-${index}`;
}

/* ────────────────────────── table column definitions ─────────────────── */
// Declared as typed constants (not inline arrays cast with `as`) so every
// render/sortValue callback below gets real parameter types from `Column<T>`
// instead of falling back to `any`.

const punchlistColumns: Column<PunchlistRow>[] = [
  {
    key: "severity",
    header: "Severity",
    render: (r) => severityBadge(r.severity),
    sortValue: (r) => ({ critical: 0, high: 1, medium: 2, low: 3 })[r.severity],
    width: "110px",
  },
  { key: "area", header: "Area", render: (r) => r.area, width: "160px" },
  { key: "finding", header: "Finding", render: (r) => r.finding },
  { key: "action", header: "Next action", render: (r) => r.action },
  {
    key: "evidence",
    header: "Evidence",
    align: "right",
    render: (r) => fmtNum(r.evidence_count, { compact: true }),
    sortValue: (r) => r.evidence_count,
    width: "90px",
  },
];

const migrationDriftColumns: Column<MigrationDriftRow>[] = [
  {
    key: "migration",
    header: "#",
    align: "right",
    render: (r) => r.migration,
    sortValue: (r) => r.migration,
    width: "70px",
  },
  { key: "filename", header: "File to apply", render: (r) => `sql/${r.filename}` },
  { key: "marker", header: "Missing object", render: (r) => `${r.marker_kind} ${r.marker_name}` },
];

const topErrorColumns: Column<TopError>[] = [
  { key: "error_type", header: "Type", render: (r) => r.error_type, width: "140px" },
  { key: "area", header: "Screen/area", render: (r) => r.area, width: "140px" },
  { key: "message", header: "Message", render: (r) => r.message_sig },
  { key: "version", header: "Version", render: (r) => r.app_version, width: "90px" },
  { key: "platform", header: "Platform", render: (r) => r.platform, width: "90px" },
  {
    key: "occurrences",
    header: "Occurrences",
    align: "right",
    render: (r) => fmtNum(r.occurrences),
    sortValue: (r) => r.occurrences,
    width: "100px",
  },
  {
    key: "users_affected",
    header: "Users affected",
    align: "right",
    render: (r) => fmtNum(r.users_affected),
    sortValue: (r) => r.users_affected,
    width: "110px",
  },
];

const versionAdoptionColumns: Column<VersionAdoptionRow>[] = [
  { key: "app_version", header: "Version", render: (r) => r.app_version, width: "100px" },
  { key: "platform", header: "Platform", render: (r) => r.platform, width: "100px" },
  {
    key: "users",
    header: "Users",
    align: "right",
    render: (r) => fmtNum(r.users),
    sortValue: (r) => r.users,
  },
  {
    key: "error_occurrences",
    header: "Errors",
    align: "right",
    render: (r) => fmtNum(r.error_occurrences),
    sortValue: (r) => r.error_occurrences,
  },
  {
    key: "error_users_affected",
    header: "Users w/ errors",
    align: "right",
    render: (r) => fmtNum(r.error_users_affected),
    sortValue: (r) => r.error_users_affected,
  },
];

const jobHealthColumns: Column<JobHealthRow>[] = [
  { key: "queue", header: "Queue", render: (r) => r.queue, width: "220px" },
  {
    key: "runs",
    header: "Runs",
    align: "right",
    render: (r) => fmtNum(r.runs),
    sortValue: (r) => r.runs,
  },
  {
    key: "failed",
    header: "Failed",
    align: "right",
    render: (r) => fmtNum(r.failed),
    sortValue: (r) => r.failed,
  },
  {
    key: "failure_rate_pct",
    header: "Failure rate",
    align: "right",
    render: (r) => fmtPct(r.failure_rate_pct),
    sortValue: (r) => r.failure_rate_pct ?? -1,
  },
  {
    key: "median_duration",
    header: "Median duration",
    align: "right",
    render: (r) => fmtDuration(r.median_duration_seconds),
    sortValue: (r) => r.median_duration_seconds ?? -1,
  },
  {
    key: "oldest_stuck",
    header: "Oldest stuck",
    align: "right",
    render: (r) =>
      r.oldest_stuck_hours !== null && r.oldest_stuck_hours !== undefined
        ? fmtDuration(r.oldest_stuck_hours * 3600)
        : "—",
    sortValue: (r) => r.oldest_stuck_hours ?? -1,
  },
];

const webhookHealthColumns: Column<WebhookHealthRow>[] = [
  { key: "provider", header: "Provider", render: (r) => r.provider, width: "160px" },
  { key: "event_type", header: "Event type", render: (r) => r.event_type },
  {
    key: "processed_count",
    header: "Processed",
    align: "right",
    render: (r) => fmtNum(r.processed_count),
    sortValue: (r) => r.processed_count,
  },
];

const dataQualityGapColumns: Column<DataQualityGap>[] = [
  { key: "area", header: "Area", render: (r) => r.area, width: "140px" },
  { key: "gap", header: "Gap", render: (r) => r.gap },
  { key: "why", header: "Why", render: (r) => r.why },
  { key: "fix", header: "Suggested fix", render: (r) => r.fix },
];

/* ─────────────────────────────── component ────────────────────────────── */

export function ReliabilitySection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<ReliabilityPayload>("reliability", {
    days,
  });

  const ce = data?.client_errors;
  const api = data?.api_health;
  const push = data?.push_funnel;
  const jobs = data?.job_health;
  const webhooks = data?.webhook_health;
  const versions = data?.version_adoption;
  const drift = data?.migration_drift;

  return (
    <BoardSection
      id="board-reliability"
      title="Reliability & dev punchlist"
      description={`What's broken, who it's hitting, and what to do about it first — ${formatBoardWindowComparison(days)}.`}
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel={data?.unavailable_reason ?? "Reliability metrics are not deployed on the API yet."}
      >
        {data ? (
          <>
            {data.metrics_degraded ? (
              <Callout tone="warn" title="Most of this card is running in degraded mode">
                board_reliability_metrics (migration 222) could not be reached
                {data.metrics_degraded_reason ? `: ${data.metrics_degraded_reason}` : "."} Version
                adoption and migration drift below are computed independently and are still live.
              </Callout>
            ) : null}

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead
                title="Punchlist"
                hint="Top rows first — read five, start working."
              />
              <p className="mb-3 text-xs leading-relaxed text-text-muted">
                Ranking formula: {data.ranking_formula}
              </p>
              <DataTable<PunchlistRow>
                rowKey={rowKeyOf("punchlist")}
                emptyLabel="Nothing urgent surfaced this window."
                columns={punchlistColumns}
                rows={data.punchlist}
                maxRows={30}
              />
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead
                title="Migration drift"
                hint={
                  drift?.available
                    ? `${drift.checked ?? 0} recent migration(s) checked`
                    : undefined
                }
              />
              {drift?.available ? (
                (drift.unapplied_count ?? 0) > 0 ? (
                  <Callout
                    tone="bad"
                    title={`${drift.unapplied_count} migration(s) in apps/api/sql/ are not applied to this database`}
                  >
                    Every &ldquo;not available yet&rdquo; card on this board traces back to one of
                    these. Apply them in the Supabase SQL editor, in order.
                  </Callout>
                ) : (
                  <Callout tone="good" title="No drift detected among recently-checked migrations">
                    All {drift.checked ?? 0} recent migration marker(s) resolved successfully.
                    {drift.inconclusive ? ` ${drift.inconclusive} probe(s) were inconclusive.` : ""}
                  </Callout>
                )
              ) : (
                <Unavailable label={drift?.reason ?? "Migration drift could not be checked."} />
              )}
              {drift?.available && (drift.unapplied?.length ?? 0) > 0 ? (
                <div className="mt-3">
                  <DataTable<MigrationDriftRow>
                    rowKey={rowKeyOf("drift")}
                    emptyLabel="Nothing unapplied."
                    initialSort={{ key: "migration", dir: "asc" }}
                    columns={migrationDriftColumns}
                    rows={drift.unapplied ?? []}
                  />
                </div>
              ) : null}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead title="Client errors & crashes" />
              {ce?.available ? (
                <>
                  <TileGrid cols={3}>
                    <Kpi
                      label="Error reports"
                      value={fmtNum(ce.errors_total)}
                      deltaPct={delta(ce.errors_total, ce.prior_errors_total)}
                      higherIsBetter={false}
                      definition="Rows written to app_error_reports in the window by the mobile app's error boundary."
                    />
                    <Kpi
                      label="Users affected"
                      value={fmtNum(ce.errors_users_affected)}
                      deltaPct={delta(ce.errors_users_affected, ce.prior_errors_users_affected)}
                      higherIsBetter={false}
                      definition="Distinct users who filed at least one error report. The signature list below is ranked by this, not raw occurrence count — that's the correct prioritisation."
                    />
                    <Kpi
                      label="Crash-free users"
                      value={fmtPct(ce.crash_free_user_rate)}
                      deltaPct={delta(ce.crash_free_user_rate, ce.prior_crash_free_user_rate)}
                      higherIsBetter
                      definition="100 x (registered users - users who filed an error) / registered users. Approximated against total registered users, not daily actives, to avoid a hard dependency on migration 212 — see data-quality gaps."
                    />
                  </TileGrid>
                  <div className="mt-4">
                    <BarSeries points={ce.error_series ?? []} tone="bad" />
                  </div>
                  <div className="mt-4">
                    <DataTable<TopError>
                      rowKey={rowKeyOf("top-error")}
                      emptyLabel="No error reports in this window."
                      initialSort={{ key: "users_affected", dir: "desc" }}
                      columns={topErrorColumns}
                      rows={ce.top_errors ?? []}
                    />
                  </div>
                </>
              ) : (
                <Unavailable label="Client error metrics need migration 222 (board_reliability_metrics) applied." />
              )}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead title="API health" />
              {api?.available ? (
                <>
                  <TileGrid cols={3}>
                    <Kpi
                      label="Requests"
                      value={fmtNum(api.api_requests_total, { compact: true })}
                      deltaPct={delta(api.api_requests_total, api.prior_api_requests_total)}
                      higherIsBetter
                      definition="Total API requests observed in the window (system_health_hourly, batched in-process)."
                    />
                    <Kpi
                      label="Server error rate"
                      value={fmtPct(api.api_error_rate_pct, 2)}
                      deltaPct={delta(api.api_error_rate_pct, api.prior_api_error_rate_pct)}
                      higherIsBetter={false}
                      definition="5xx responses / total requests. There is no per-endpoint breakdown or request-latency tracking in this schema (see data-quality gaps), so this is the only API-health rate available."
                    />
                    <Kpi
                      label="Healthy hours (proxy uptime)"
                      value={fmtPct(api.api_healthy_hours_pct)}
                      deltaPct={delta(api.api_healthy_hours_pct, api.prior_api_healthy_hours_pct)}
                      higherIsBetter
                      sub={`${fmtNum(api.api_hours_with_data)} of ${days * 24}h in window have data`}
                      definition="Share of hours in the window with a server-error rate <= 1% (hours with zero traffic count as healthy). Not a real synthetic uptime check — see data-quality gaps."
                    />
                  </TileGrid>
                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <p className="mb-2 text-xs font-medium text-text-muted">Requests / day</p>
                      <BarSeries
                        points={(api.api_health_series ?? []).map((p) => ({ label: p.label, value: p.requests }))}
                        tone="neutral"
                      />
                    </div>
                    <div>
                      <p className="mb-2 text-xs font-medium text-text-muted">Error rate / day</p>
                      <BarSeries
                        points={(api.api_health_series ?? []).map((p) => ({
                          label: p.label,
                          value: p.error_rate ?? 0,
                        }))}
                        tone="bad"
                        valueFormat={(v) => fmtPct(v, 2)}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <Unavailable label="API health metrics need migration 222 (board_reliability_metrics) applied." />
              )}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead title="Version adoption & forced-update health" />
              {versions?.available ? (
                <>
                  <TileGrid cols={3}>
                    <Kpi
                      label="Active users seen"
                      value={fmtNum(versions.total_active_users)}
                      definition="Distinct users with a recorded app_version in the window (user_app_activity)."
                    />
                    <Kpi
                      label="On newest version"
                      value={fmtPct(versions.newest_version_adoption)}
                      sub={`v${versions.newest_version ?? "—"} · ${fmtNum(versions.newest_version_users)} users`}
                      higherIsBetter
                      definition="Share of active users on the highest semver version seen this window. A low share means a large cohort is stuck on an outdated build."
                    />
                    <Kpi
                      label="Versions flagged"
                      value={fmtNum(versions.flagged_versions?.length ?? 0)}
                      tone={(versions.flagged_versions?.length ?? 0) > 0 ? "bad" : "good"}
                      higherIsBetter={false}
                      definition="Versions with >= 20 users where at least 5% (min 3) hit a client error this window — a candidate for a forced-update prompt or hotfix. A missing-import ReferenceError once crashed production this way; this is exactly the check that catches it next time."
                    />
                  </TileGrid>
                  {(versions.flagged_versions?.length ?? 0) > 0 ? (
                    <div className="mt-3">
                      <Callout tone="bad" title="Large cohorts on a version with known errors">
                        {versions.flagged_versions?.map((v) => v.app_version).join(", ")} — see the
                        punchlist and the table below.
                      </Callout>
                    </div>
                  ) : null}
                  <div className="mt-4">
                    <DataTable<VersionAdoptionRow>
                      rowKey={rowKeyOf("version")}
                      emptyLabel="No version data recorded yet."
                      initialSort={{ key: "users", dir: "desc" }}
                      columns={versionAdoptionColumns}
                      rows={versions.versions ?? []}
                    />
                  </div>
                </>
              ) : (
                <Unavailable label="Version adoption is unavailable (user_app_activity / admin_app_version_breakdown could not be reached)." />
              )}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead title="Push notification delivery funnel" />
              {push?.available ? (
                <>
                  <Funnel
                    unit="sends"
                    steps={[
                      {
                        label: "Scheduled",
                        value: push.push_scheduled ?? 0,
                        note: "Every notification_log row, including ones skipped for no push token",
                      },
                      { label: "Sent to Expo", value: push.push_sent ?? 0 },
                      {
                        label: "Delivered",
                        value: push.push_delivered ?? 0,
                        note: "Expo accepted the ticket — not a confirmed on-device receipt",
                      },
                      { label: "Opened", value: push.push_opened ?? 0 },
                    ]}
                  />
                  <TileGrid cols={3}>
                    <Kpi
                      label="Users with no push token"
                      value={fmtPct(push.push_users_without_token_pct)}
                      higherIsBetter={false}
                      sub={`${fmtNum((push.push_users_total ?? 0) - (push.push_users_with_token ?? 0))} of ${fmtNum(push.push_users_total)} users`}
                      definition="Share of all registered users with zero rows in user_push_tokens. An unreachable user is a retention problem, not just a delivery one."
                    />
                    <Kpi
                      label="Scheduled (prior window)"
                      value={fmtNum(push.prior_push_scheduled)}
                      deltaPct={delta(push.push_scheduled, push.prior_push_scheduled)}
                      higherIsBetter
                      definition="notification_log rows in the immediately preceding window of equal length."
                    />
                    <Kpi
                      label="Opened (prior window)"
                      value={fmtNum(push.prior_push_opened)}
                      deltaPct={delta(push.push_opened, push.prior_push_opened)}
                      higherIsBetter
                      definition="notification_open_events rows in the immediately preceding window of equal length."
                    />
                  </TileGrid>
                </>
              ) : (
                <Unavailable label="Push funnel metrics need migration 222 (board_reliability_metrics) applied." />
              )}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead title="Background job health" />
              {jobs?.available ? (
                <>
                  <TileGrid cols={3}>
                    <Kpi
                      label="Runs"
                      value={fmtNum(jobs.jobs_runs_total)}
                      deltaPct={delta(jobs.jobs_runs_total, jobs.prior_jobs_runs_total)}
                      higherIsBetter
                      definition="Rows created in the window across all 6 tracked job queues (ingestion, coaching plan generation, client migrations, automation runs, program-agent-v2 generation, content processing)."
                    />
                    <Kpi
                      label="Failure rate"
                      value={fmtPct(jobs.jobs_failure_rate_pct)}
                      deltaPct={delta(jobs.jobs_failure_rate_pct, jobs.prior_jobs_failure_rate_pct)}
                      higherIsBetter={false}
                      definition="Rows with status = 'failed' created in the window, across all 6 queues combined."
                    />
                    <Kpi
                      label="Failed"
                      value={fmtNum(jobs.jobs_failed_total)}
                      deltaPct={delta(jobs.jobs_failed_total, jobs.prior_jobs_failed_total)}
                      higherIsBetter={false}
                      definition="Raw failed-row count in the window, all 6 queues combined."
                    />
                  </TileGrid>
                  <div className="mt-4">
                    <DataTable<JobHealthRow>
                      rowKey={rowKeyOf("job")}
                      emptyLabel="No job queues found."
                      initialSort={{ key: "failure_rate_pct", dir: "desc" }}
                      columns={jobHealthColumns}
                      rows={jobs.job_health ?? []}
                    />
                  </div>
                </>
              ) : (
                <Unavailable label="Job health metrics need migration 222 (board_reliability_metrics) applied." />
              )}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead title="Webhook health" />
              {webhooks?.available ? (
                <>
                  <Callout tone="neutral" title="Only coaching_stripe_events persists anything">
                    Resend, Sendblue, Telnyx, Whop, and RevenueCat webhook routers don&rsquo;t write a
                    received/failed ledger, so this table is the only measurable webhook signal in the
                    codebase — and it only counts events that finished processing without raising, not
                    ones that failed. See data-quality gaps.
                  </Callout>
                  <div className="mt-3">
                    <TileGrid cols={2}>
                      <Kpi
                        label="Processed (Stripe/coaching)"
                        value={fmtNum(webhooks.webhook_processed_total)}
                        deltaPct={delta(webhooks.webhook_processed_total, webhooks.prior_webhook_processed_total)}
                        higherIsBetter
                        definition="coaching_stripe_events rows written in the window. A row is only written after the handler finishes without raising, so this is 'processed', not 'received'."
                      />
                      <Kpi
                        label="Event types seen"
                        value={fmtNum(webhooks.webhook_health?.length ?? 0)}
                        definition="Distinct Stripe event types processed in the window."
                      />
                    </TileGrid>
                  </div>
                  <div className="mt-4">
                    <DataTable<WebhookHealthRow>
                      rowKey={rowKeyOf("webhook")}
                      emptyLabel="No webhook events processed in this window."
                      initialSort={{ key: "processed_count", dir: "desc" }}
                      columns={webhookHealthColumns}
                      rows={webhooks.webhook_health ?? []}
                    />
                  </div>
                </>
              ) : (
                <Unavailable label="Webhook health metrics need migration 222 (board_reliability_metrics) applied." />
              )}
            </div>

            {/* ---------------------------------------------------------- */}
            <div>
              <SubHead
                title="Data-quality gaps"
                hint="Instrumentation the board wants but the schema can't provide yet"
              />
              <DataTable<DataQualityGap>
                rowKey={rowKeyOf("gap")}
                emptyLabel="No known gaps."
                columns={dataQualityGapColumns}
                rows={data.data_quality_gaps}
                maxRows={20}
              />
            </div>
          </>
        ) : null}
      </SectionBody>
    </BoardSection>
  );
}
