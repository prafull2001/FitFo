"use client";
import { formatBoardWindowBadge } from "@/components/admin/board/boardWindow";

import Link from "next/link";

import {
  BoardSection,
  SubHead,
  TileGrid,
  Kpi,
  BarSeries,
  RankedBars,
  DataTable,
  Unavailable,
  Badge,
  Callout,
  SectionBody,
  fmtNum,
  fmtMoney,
  fmtPct,
  share,
  delta,
  type Column,
  type SeriesPoint,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ─────────────────────────────── payload types ────────────────────────── */

interface ReasonRow {
  code: string;
  label: string;
  count: number;
  share: number | null;
}

interface CommentRow {
  id: string;
  created_at: string | null;
  product: string;
  reason_code: string | null;
  comment: string;
}

interface AtRiskRow {
  user_id: string;
  username: string | null;
  product: string;
  risk_score: number | null;
  workout_count: number;
  days_since_workout: number | null;
  current_streak_days: number | null;
  reasons: string[];
}

interface TenureBuckets {
  month_1?: number;
  month_2?: number;
  month_3?: number;
  month_4_6?: number;
  month_7_plus?: number;
}

interface WinbackSegments {
  min_workouts?: number;
  total?: number;
  pro?: number;
  coaching?: number;
  tier_5_19?: number;
  tier_20_49?: number;
  tier_50_plus?: number;
}

interface ChurnBoardPayload {
  available: boolean;
  degraded?: boolean;
  degraded_reason?: string | null;
  unavailable_reason?: string;

  days: number;
  window_start: string | null;
  window_end: string | null;

  active_subscribers_now: number | null;
  churned_users_window: number | null;
  logo_churn_rate: number | null;
  prior_churned_users_window: number | null;
  prior_logo_churn_rate: number | null;

  pro_voluntary_window: number | null;
  pro_involuntary_window: number | null;
  coaching_voluntary_window: number | null;
  coaching_involuntary_window: number | null;
  prior_voluntary_window: number | null;
  prior_involuntary_window: number | null;
  pro_in_grace_now: number | null;
  coaching_past_due_now: number | null;

  gross_revenue_churn_cents: number | null;
  net_revenue_churn_cents: number | null;
  prior_gross_revenue_churn_cents: number | null;

  median_tenure_days: number | null;
  tenure_buckets: TenureBuckets;
  tenure_sample_size: number;

  paying_users_total: number | null;
  silent_churn_14d: number | null;
  silent_churn_28d: number | null;
  silent_churn_60d: number | null;

  reasons: ReasonRow[];
  reasons_submissions_total: number;
  comments: CommentRow[];
  comments_total: number;

  at_risk: AtRiskRow[];
  at_risk_total: number;

  winback: WinbackSegments;
  winback_total: number;

  pauses_available: boolean;
  pauses_active: number;
  pauses_resumed: number;
  pauses_expired: number;
  pauses_canceled: number;
  pauses_total: number;
}

/* ──────────────────────────────── helpers ─────────────────────────────── */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function fmtDays(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return `${n}d`;
}

function codeToLabel(code: string | null | undefined): string {
  if (!code) return "Uncategorized";
  return code
    .split("_")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

const TENURE_BUCKET_ORDER: Array<{ key: keyof TenureBuckets; label: string }> = [
  { key: "month_1", label: "Month 1" },
  { key: "month_2", label: "Month 2" },
  { key: "month_3", label: "Month 3" },
  { key: "month_4_6", label: "Months 4-6" },
  { key: "month_7_plus", label: "Month 7+" },
];

/* ─────────────────────────────── component ────────────────────────────── */

export function ChurnSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<ChurnBoardPayload>("churn", { days });

  const reasons = data?.reasons ?? [];
  const comments = data?.comments ?? [];
  const atRisk = data?.at_risk ?? [];
  const tenureBuckets = data?.tenure_buckets ?? {};
  const winback = data?.winback ?? {};

  const tenurePoints: SeriesPoint[] = TENURE_BUCKET_ORDER.map(({ key, label }) => ({
    label,
    value: tenureBuckets[key] ?? 0,
  }));

  const winbackTierRows = [
    { label: "5-19 workouts", value: winback.tier_5_19 ?? 0 },
    { label: "20-49 workouts", value: winback.tier_20_49 ?? 0 },
    { label: "50+ workouts", value: winback.tier_50_plus ?? 0 },
  ];

  const atRiskColumns: Array<Column<AtRiskRow>> = [
    {
      key: "user",
      header: "User",
      render: (row) => (
        <Link
          href={`/admin/board?s=hub&user=${encodeURIComponent(row.user_id)}`}
          className="font-medium text-primary hover:underline"
        >
          {row.username ? `@${row.username}` : `user-${row.user_id.slice(0, 8)}`}
        </Link>
      ),
      sortValue: (row) => row.username ?? row.user_id,
    },
    {
      key: "product",
      header: "Product",
      render: (row) => <Badge tone="neutral">{row.product}</Badge>,
      sortValue: (row) => row.product,
    },
    {
      key: "risk_score",
      header: "Risk",
      align: "right",
      render: (row) => (row.risk_score === null ? "—" : fmtNum(row.risk_score)),
      sortValue: (row) => row.risk_score ?? -1,
    },
    {
      key: "reasons",
      header: "Why",
      render: (row) =>
        row.reasons.length ? (
          <span className="text-xs text-text-secondary">{row.reasons.join(" · ")}</span>
        ) : (
          "—"
        ),
    },
    {
      key: "days_since_workout",
      header: "Since workout",
      align: "right",
      render: (row) => fmtDays(row.days_since_workout),
      sortValue: (row) => row.days_since_workout ?? 9_999,
    },
    {
      key: "streak",
      header: "Streak",
      align: "right",
      render: (row) => (row.current_streak_days === null ? "—" : `${row.current_streak_days}d`),
      sortValue: (row) => row.current_streak_days ?? 0,
    },
    {
      key: "workouts",
      header: "Lifetime workouts",
      align: "right",
      render: (row) => fmtNum(row.workout_count),
      sortValue: (row) => row.workout_count,
    },
  ];

  const commentColumns: Array<Column<CommentRow>> = [
    {
      key: "created_at",
      header: "When",
      render: (row) => fmtDate(row.created_at),
      sortValue: (row) => row.created_at ?? "",
    },
    {
      key: "product",
      header: "Product",
      render: (row) => <Badge tone="neutral">{row.product}</Badge>,
      sortValue: (row) => row.product,
    },
    {
      key: "reason_code",
      header: "Category",
      render: (row) => codeToLabel(row.reason_code),
      sortValue: (row) => row.reason_code ?? "",
    },
    {
      key: "comment",
      header: "Comment",
      render: (row) => <span className="italic text-text-primary">&ldquo;{row.comment}&rdquo;</span>,
      width: "50%",
    },
  ];

  const billingTroubleNow = (data?.pro_in_grace_now ?? 0) + (data?.coaching_past_due_now ?? 0);
  const coachingChurnedWindow = (data?.coaching_voluntary_window ?? 0) + (data?.coaching_involuntary_window ?? 0);
  const medianTenureDays = data?.median_tenure_days ?? null;

  return (
    <BoardSection
      id="board-churn"
      title="Churn & retention loss"
      description="Why people leave, and who is about to. Billing churn (cancellations, failed payments) is tracked separately from usage churn (still paying, no longer training) — they need completely different fixes."
      actions={
        <button
          type="button"
          onClick={reload}
          disabled={loading}
          className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      }
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="Churn metrics aren't available yet."
        unavailableHint={data?.unavailable_reason}
      >
        {data?.degraded ? (
          <Callout tone="warn" title="Reduced view">
            {data?.degraded_reason ?? "Running on a fallback data source."}
          </Callout>
        ) : null}

        <div>
          <SubHead
            title="Headline: billing churn"
            hint={`${formatBoardWindowBadge(data?.days ?? days)} vs the equal-length period before it`}
          />
          <TileGrid cols={4}>
            <Kpi
              label="Logo churn rate"
              value={fmtPct(data?.logo_churn_rate)}
              deltaPct={delta(data?.logo_churn_rate, data?.prior_logo_churn_rate)}
              higherIsBetter={false}
              sub={`${fmtNum(data?.churned_users_window)} of ${fmtNum(
                (data?.active_subscribers_now ?? 0) + (data?.churned_users_window ?? 0),
              )} subscribers at window start`}
              definition="Subscribers who churned this window ÷ (currently-active subscribers + this window's churn) — an approximation of the start-of-window base, since there's no historical subscriber-count snapshot. Billing churn only; does not include silent/usage churn."
            />
            <Kpi
              label="Churned subscribers"
              value={fmtNum(data?.churned_users_window)}
              deltaPct={delta(data?.churned_users_window, data?.prior_churned_users_window)}
              higherIsBetter={false}
              sub="Pro + coaching, confirmed lost access"
              definition="Distinct users who lost paid access (cancelled or expired, not counting still-active pending cancels) in the trailing window."
            />
            <Kpi
              label="Voluntary churn"
              value={fmtNum((data?.pro_voluntary_window ?? 0) + (data?.coaching_voluntary_window ?? 0))}
              deltaPct={delta(
                (data?.pro_voluntary_window ?? 0) + (data?.coaching_voluntary_window ?? 0),
                data?.prior_voluntary_window,
              )}
              higherIsBetter={false}
              sub={`Pro ${fmtNum(data?.pro_voluntary_window)} · Coaching ${fmtNum(data?.coaching_voluntary_window)}`}
              definition="Explicit cancellations (Pro status='cancelled', coaching canceled_by client/coach/admin). The fix is product/pricing/retention — the user chose to leave."
            />
            <Kpi
              label="Involuntary churn"
              value={fmtNum((data?.pro_involuntary_window ?? 0) + (data?.coaching_involuntary_window ?? 0))}
              deltaPct={delta(
                (data?.pro_involuntary_window ?? 0) + (data?.coaching_involuntary_window ?? 0),
                data?.prior_involuntary_window,
              )}
              higherIsBetter={false}
              tone="warn"
              sub={`Pro ${fmtNum(data?.pro_involuntary_window)} · Coaching ${fmtNum(data?.coaching_involuntary_window)}`}
              definition="Payment/renewal failures (Pro status='expired' on a paid period, coaching auto-lapsed after failed invoices) — this is the RECOVERABLE kind of churn: a card retry or dunning email wins these back, no product change needed."
            />
          </TileGrid>
        </div>

        <div>
          <SubHead title="Billing trouble right now" hint="Not yet churned — still recoverable" />
          <TileGrid cols={3}>
            <Kpi
              label="Pro in grace period"
              value={fmtNum(data?.pro_in_grace_now)}
              higherIsBetter={false}
              definition="RevenueCat subscription_state rows currently status='in_grace_period' — Apple is retrying a failed charge. These have not churned yet."
            />
            <Kpi
              label="Coaching past due"
              value={fmtNum(data?.coaching_past_due_now)}
              higherIsBetter={false}
              definition="coaching_entitlements currently status='past_due' — Stripe invoice failed and is retrying. Access is often still active."
            />
            <Kpi
              label="Revenue churn (gross)"
              value={fmtMoney(data?.gross_revenue_churn_cents, { cents: true })}
              deltaPct={delta(data?.gross_revenue_churn_cents, data?.prior_gross_revenue_churn_cents)}
              higherIsBetter={false}
              sub={`Net: ${fmtMoney(data?.net_revenue_churn_cents, { cents: true })} (no expansion revenue tracked, so net = gross)`}
              definition="Estimated recurring revenue lost from this window's churn: Pro uses RevenueCat's next-charge estimate, coaching uses the offer's list price. Approximate, not a ledger reconciliation."
            />
          </TileGrid>
          {billingTroubleNow > 0 ? (
            <div className="mt-3">
              <Callout tone="warn" title={`${fmtNum(billingTroubleNow)} accounts are in active billing trouble`}>
                These are still paying customers with a failing card or lapsed invoice — a dunning nudge or card-update
                prompt recovers them before they become confirmed involuntary churn.
              </Callout>
            </div>
          ) : null}
        </div>

        <div>
          <SubHead title="Why they leave" hint={`${fmtNum(data?.reasons_submissions_total)} submissions in window`} />
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-xs text-text-muted">Stated reasons, ranked</p>
              <RankedBars
                rows={reasons.map((r) => ({
                  label: r.label,
                  value: r.count,
                  sub: r.share !== null ? `${r.share}%` : undefined,
                }))}
                tone="bad"
                emptyLabel="No cancellation-form reasons in this window."
              />
            </div>
            <div>
              <p className="mb-2 text-xs text-text-muted">
                Verbatim comments — the highest-signal thing on this board
              </p>
              <DataTable
                columns={commentColumns}
                rows={comments}
                rowKey={(row) => row.id}
                maxRows={comments.length || 50}
                emptyLabel="No free-text comments in this window."
              />
              {data && data.comments_total > comments.length ? (
                <p className="mt-2 text-xs text-text-muted">
                  Showing {comments.length} of {fmtNum(data.comments_total)} comments.
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div>
          <SubHead
            title="Survival before churn"
            hint={
              medianTenureDays !== null
                ? `Median tenure at cancellation: ${Math.round(medianTenureDays)}d (n=${fmtNum(data?.tenure_sample_size)})`
                : undefined
            }
          />
          <p className="mb-2 text-xs text-text-muted">
            Churn events this window, bucketed by how long they'd been a paying subscriber. Month-1 churn is an
            onboarding problem; month-7+ churn is a value/pricing problem — different fixes.
          </p>
          <BarSeries points={tenurePoints} tone="bad" valueFormat={(v) => `${fmtNum(v)} churned`} />
        </div>

        <div>
          <SubHead
            title="Silent / usage churn"
            hint="Still paying, no longer training — distinct from billing churn"
          />
          <TileGrid cols={3}>
            <Kpi
              label="Quiet 14+ days"
              value={fmtNum(data?.silent_churn_14d)}
              higherIsBetter={false}
              sub={`${share(data?.silent_churn_14d, data?.paying_users_total)} of ${fmtNum(data?.paying_users_total)} payers`}
              definition="Currently-paying users (Pro active/trialing/in-grace or coaching access_active) with no completed workout in 14 days. Still billing revenue today — the next cancellation wave."
            />
            <Kpi
              label="Quiet 28+ days"
              value={fmtNum(data?.silent_churn_28d)}
              higherIsBetter={false}
              sub={`${share(data?.silent_churn_28d, data?.paying_users_total)} of ${fmtNum(data?.paying_users_total)} payers`}
              definition="Same population, 28-day threshold — a stronger usage-churn signal than 14d."
            />
            <Kpi
              label="Quiet 60+ days"
              value={fmtNum(data?.silent_churn_60d)}
              higherIsBetter={false}
              sub={`${share(data?.silent_churn_60d, data?.paying_users_total)} of ${fmtNum(data?.paying_users_total)} payers`}
              definition="Paying but essentially gone. These accounts are billing churn waiting to happen, not a healthy retained base."
            />
          </TileGrid>
        </div>

        <div>
          <SubHead
            title="At-risk users"
            right={<span className="text-xs text-text-muted">{fmtNum(data?.at_risk_total)} flagged</span>}
          />
          <p className="mb-2 text-xs text-text-muted">
            Currently-paying accounts with at least one live warning sign (payment failing, trial ending with no
            workouts, a streak about to break, or a long gap since their last workout), ranked by a composite risk
            score. Click through to the full account history.
          </p>
          <DataTable
            columns={atRiskColumns}
            rows={atRisk}
            rowKey={(row) => row.user_id}
            initialSort={{ key: "risk_score", dir: "desc" }}
            maxRows={Math.max(atRisk.length, 100)}
            emptyLabel="No currently-paying accounts are showing a risk signal right now."
          />
          {data && data.at_risk_total > atRisk.length ? (
            <p className="mt-2 text-xs text-text-muted">
              Showing {atRisk.length} of {fmtNum(data.at_risk_total)} at-risk accounts.
            </p>
          ) : null}
        </div>

        <div>
          <SubHead title="Win-back pool" hint="Churned, but proved the product worked for them before they left" />
          <TileGrid cols={3}>
            <Kpi
              label="Pool size"
              value={fmtNum(winback.total)}
              definition={`All-time churned users (pro or coaching) who logged at least ${winback.min_workouts ?? 5} workouts before leaving — not window-limited, since sizing a re-engagement campaign needs the full addressable list.`}
            />
            <Kpi label="From FitFo Pro" value={fmtNum(winback.pro)} definition="Win-back pool members who churned from FitFo Pro." />
            <Kpi
              label="From coaching"
              value={fmtNum(winback.coaching)}
              definition="Win-back pool members who churned from a coaching subscription."
            />
          </TileGrid>
          <div className="mt-4">
            <p className="mb-2 text-xs text-text-muted">Segmented by how much they'd used the product</p>
            <RankedBars
              rows={winbackTierRows}
              tone="good"
              valueFormat={(v) => fmtNum(v)}
              emptyLabel="No win-back segment data yet."
            />
          </div>
        </div>

        <div>
          <SubHead title="Pauses vs cancels" hint="Pause-instead-of-cancel mechanic (coaching)" />
          {data?.pauses_available ? (
            <TileGrid cols={4}>
              <Kpi label="Paused (active)" value={fmtNum(data?.pauses_active)} definition="Coaching subscriptions currently paused rather than cancelled." />
              <Kpi
                label="Resumed"
                value={fmtNum(data?.pauses_resumed)}
                tone="good"
                higherIsBetter
                definition="Paused subscriptions that came back — either automatically at resumes_at or manually resumed early. A win: the customer didn't churn."
              />
              <Kpi label="Expired" value={fmtNum(data?.pauses_expired)} definition="Pause window ran out; billing should have resumed automatically." />
              <Kpi
                label="Pauses vs. coaching cancels"
                value={
                  coachingChurnedWindow > 0
                    ? `${fmtNum(data?.pauses_total)} : ${fmtNum(coachingChurnedWindow)}`
                    : fmtNum(data?.pauses_total)
                }
                definition="Pauses taken this window compared to confirmed coaching cancellations in the same window — a rising ratio means the pause option is successfully deflecting cancels."
              />
            </TileGrid>
          ) : (
            <Unavailable
              label="Pause data isn't available."
              hint="coaching_subscription_pauses is a parked table (036_coaching_schema.sql) — apply it when the multi-tier launch ships to populate this."
            />
          )}
        </div>
      </SectionBody>
    </BoardSection>
  );
}
