"use client";

/**
 * THE DAILY LEDGER — the default admin board tab, read every morning.
 *
 * Mirrors `app.services.board_daily.get_daily_board` exactly (payload shapes
 * below). All aggregation for everything except RevenueCat lives in the
 * `board_daily_metrics` SQL function (sql/223_board_daily.sql) — read that
 * migration's header comment for the community-revenue attribution path,
 * the churn-event definitions (reused from board_churn), and exactly why
 * RevenueCat can't be computed in SQL at all (no purchase ledger exists in
 * Postgres for it — only a live Charts API call, done in Python).
 *
 * Day-bucketing rule, stated once here for every chart/table on this page:
 * a "day" is the UTC calendar day. The window always ends on TODAY, included
 * as a partial, still-accumulating day (that's what "today so far" means).
 *
 * ── Two-tier layout ──────────────────────────────────────────────────────
 * This page is an executive briefing, not a data dump. Above the fold
 * (always visible): the loudest alerts, a single six-tile "Yesterday vs.
 * 7-day-average" snapshot, one combined revenue chart, and a 14-row
 * condensed ledger. Every number that used to require scrolling still
 * exists — it's one click away behind the "Show full detail" disclosure,
 * moved verbatim (same components, same derivations, same definitions):
 * the full all-column ledger, window totals, the RevenueCat/Stripe
 * per-provider blocks, community sales & joins, daily user/churn metrics,
 * and the cancellation-reasons breakdown. No metric was recomputed or
 * dropped to build the briefing — it only reorders and re-labels what
 * already existed.
 */

import { useMemo, useState } from "react";

import {
  BarSeries,
  Badge,
  BoardSection,
  Callout,
  DataTable,
  Kpi,
  RankedBars,
  SectionBody,
  Sparkline,
  SubHead,
  TileGrid,
  Unavailable,
  delta,
  fmtMoney,
  fmtNum,
  fmtPct,
  type Column,
  type SeriesPoint,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ─────────────────────────────── payload types ───────────────────────────── */

interface DailyRow {
  date: string;
  stripe_gross_cents: number;
  stripe_sales_count: number;
  community_gross_cents: number;
  unattributed_gross_cents: number;
  new_users: number;
  dau: number;
  activated: number;
  workouts: number;
  cancellations: number;
  churned_subs: number;
  failed_payments: number;
  new_subs: number;
  net_subs: number;
  community_joins: number;
  revenuecat_gross_cents: number | null;
  revenuecat_sales_count: null;
  total_cents: number | null;
}

interface StripeFixed {
  stripe_yesterday_cents: number;
  stripe_prior_yesterday_cents: number;
  stripe_today_so_far_cents: number;
  stripe_avg7d_cents: number | null;
  stripe_prior_avg7d_cents: number | null;
  stripe_total30d_cents: number;
  stripe_prior_total30d_cents: number;
  stripe_mtd_cents: number;
  stripe_prior_mtd_cents: number;
}

interface RevenueCatBlock {
  available: boolean;
  note: string | null;
  fetch_cap_days: number;
  yesterday_cents: number | null;
  today_so_far_cents: number | null;
  avg7d_cents: number | null;
  prior_avg7d_cents: number | null;
  total30d_cents: number | null;
  prior_total30d_cents: number | null;
  mtd_cents: number | null;
  days_with_data: number;
  days_with_data_last30: number;
  mrr_cents: number | null;
  arr_cents: number | null;
  active_subscriptions: number | null;
  revenue_7d_cents: number | null;
  source: string | null;
}

interface CommunityRevenueRow {
  id: string;
  name: string;
  coach_name: string | null;
  coach_handle: string | null;
  is_default: boolean | null;
  revenue_window_cents: number;
  revenue_yesterday_cents: number;
  members_total: number | null;
  paying_members: number | null;
  revenue_sparkline: number[];
}

interface CommunityJoinRow {
  id: string;
  name: string;
  coach_name: string | null;
  coach_handle: string | null;
  members_total: number;
  joined_today: number;
  joined_7d: number;
  joined_window: number;
  converted_share_pct: number | null;
  join_sparkline: number[];
}

interface CancellationReason {
  code: string;
  label: string;
  count: number;
  share: number | null;
}

interface AlertItem {
  tone: "bad" | "warn";
  title: string;
  body: string;
}

interface StripeSnapshot {
  available: boolean;
  configured: boolean;
  mrr_cents: number | null;
  active_subscriptions: number | null;
  gross_volume_7d_cents: number | null;
  currency: string;
}

interface RevenueCatSnapshot {
  available: boolean;
  configured: boolean;
  mrr_cents: number | null;
  active_subscriptions: number | null;
  revenue_7d_cents: number | null;
  currency: string;
}

interface DailyBoardPayload {
  available: boolean;
  degraded?: boolean;
  degraded_reason?: string;
  unavailable_reason?: string;
  days: number;
  source?: string;
  window_start?: string | null;
  window_end?: string | null;

  daily_rows: DailyRow[];
  stripe?: StripeFixed;
  revenuecat?: RevenueCatBlock;

  community_yesterday_cents?: number;
  community_window_cents?: number;
  unattributed_yesterday_cents?: number;
  unattributed_window_cents?: number;
  unattributed_txn_count_window?: number;
  communities_by_revenue_total?: number;
  communities_by_joins_total?: number;
  community_revenue_rows?: CommunityRevenueRow[];
  community_join_rows?: CommunityJoinRow[];

  cancellation_reasons?: CancellationReason[];
  cancellation_reasons_total?: number;

  alerts?: AlertItem[];

  // Degraded-only fallback (migration 223 not yet applied).
  stripe_snapshot?: StripeSnapshot;
  revenuecat_snapshot?: RevenueCatSnapshot;
}

/* ─────────────────────────────── helpers ─────────────────────────────────── */

function dayLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function toSeries(rows: DailyRow[], key: keyof DailyRow): SeriesPoint[] {
  return rows.map((r) => ({ label: dayLabel(r.date), value: Number(r[key]) || 0 }));
}

function sumInt(rows: DailyRow[], key: keyof DailyRow): number {
  return rows.reduce((acc, r) => acc + (Number(r[key]) || 0), 0);
}

/**
 * Yesterday's value + trailing avg (up to `n` completed days), excluding
 * today (the last, still-partial row) from both.
 *
 * `sinceFirstNonZero` exists for metrics whose instrumentation shipped
 * partway through the window. DAU is the live case: user_daily_activity only
 * started recording on 30 Jul, so five of the last seven days are zero
 * because nothing was writing rows, not because nobody opened the app.
 * Averaging those in gave a baseline of 59 against a real day of 413, which
 * the tile then reported as "up 600%" — a number that says more about our
 * migration date than our product. With the flag the average covers only the
 * days the metric could actually be measured, and `days` says how many that
 * was so the label can be honest about it.
 */
function yesterdayVsAvg(
  rows: DailyRow[],
  key: keyof DailyRow,
  n = 7,
  { sinceFirstNonZero = false }: { sinceFirstNonZero?: boolean } = {},
): { yesterday: number | null; avg: number | null; days: number } {
  if (rows.length < 2) return { yesterday: null, avg: null, days: 0 };
  const completed = rows.slice(0, -1);
  const yesterday = Number(completed[completed.length - 1]?.[key]) ?? null;

  let window = completed.slice(-n);
  if (sinceFirstNonZero) {
    const firstReal = window.findIndex((r) => Number(r[key]) > 0);
    window = firstReal === -1 ? [] : window.slice(firstReal);
  }

  const vals = window.map((r) => Number(r[key])).filter((v) => Number.isFinite(v));
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  return { yesterday, avg, days: vals.length };
}

/**
 * The last `n` completed days of one metric, oldest first, for a tile
 * sparkline.
 *
 * A single number plus a percentage tells you where we landed but not where
 * we are heading, and on this board the percentage is often against a base
 * too small to mean anything. The shape does the work the number can't: two
 * weeks of signups falling steadily reads instantly, where "204, down 16.4%"
 * does not. Excludes today, which is still accumulating.
 */
function trailingSeries(rows: DailyRow[], key: keyof DailyRow, n = 14): number[] {
  if (rows.length < 2) return [];
  return rows
    .slice(0, -1)
    .slice(-n)
    .map((r) => Number(r[key]) || 0);
}

const REASON_TONE = ["bad", "warn", "neutral", "neutral", "neutral"] as const;

/* ───────────────────────────────── component ─────────────────────────────── */

/**
 * The slice of the Executive payload the Daily tab borrows.
 *
 * The ticket asks the Daily tab to be "a summary of basically everything that
 * is necessary and vital", but Daily's own RPC only knows about the ledger —
 * yesterday's rows. The company's standing figures live on the Executive tab,
 * three clicks away. Rather than recompute anything, this reads the same
 * endpoint Executive does and promotes six of its numbers; nothing is removed
 * from Executive, and no metric is invented here.
 *
 * Deliberately NOT promoted: MAU, WAU and DAU/MAU stickiness. user_daily_activity
 * has only been recording since 30 Jul, so MAU and WAU are currently the same
 * two days and their ratio flatters us badly. They stay on the Executive tab
 * where their caveat is written next to them.
 */
interface ExecutiveSlice {
  available?: boolean;
  total_users: number | null;
  prior_total_users: number | null;
  new_users_window: number | null;
  prior_new_users_window: number | null;
  activation_rate: number | null;
  prior_activation_rate: number | null;
  paying_users_total: number | null;
  prior_paying_users_total: number | null;
  coaching_mrr_cents: number | null;
  workouts_window: number | null;
  prior_workouts_window: number | null;
  headlines?: string[];
}

export function DailySection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<DailyBoardPayload>("daily", { days });
  const { data: exec } = useBoardSection<ExecutiveSlice>("executive", { days });

  // Two lines maximum: enough to say what happened, short enough to read.
  const execHeadlines = useMemo(() => (exec?.headlines ?? []).slice(0, 2), [exec?.headlines]);

  const rows: DailyRow[] = useMemo(() => data?.daily_rows ?? [], [data]);
  const hasRows = rows.length > 0;

  const rcKnownRows = useMemo(() => rows.filter((r) => r.revenuecat_gross_cents !== null), [rows]);
  const rcSeries = useMemo(() => toSeries(rcKnownRows, "revenuecat_gross_cents"), [rcKnownRows]);
  const stripeSeries = useMemo(() => toSeries(rows, "stripe_gross_cents"), [rows]);
  const communitySeries = useMemo(() => toSeries(rows, "community_gross_cents"), [rows]);
  const joinsSeries = useMemo(() => toSeries(rows, "community_joins"), [rows]);
  const signupsSeries = useMemo(() => toSeries(rows, "new_users"), [rows]);
  const dauSeries = useMemo(() => toSeries(rows, "dau"), [rows]);
  const activatedSeries = useMemo(() => toSeries(rows, "activated"), [rows]);
  const workoutsSeries = useMemo(() => toSeries(rows, "workouts"), [rows]);
  const cancellationsSeries = useMemo(() => toSeries(rows, "cancellations"), [rows]);
  const churnedSeries = useMemo(() => toSeries(rows, "churned_subs"), [rows]);
  const failedPaymentsSeries = useMemo(() => toSeries(rows, "failed_payments"), [rows]);

  const totals = useMemo(() => {
    const allRcKnown = hasRows && rows.every((r) => r.revenuecat_gross_cents !== null);
    return {
      stripe: sumInt(rows, "stripe_gross_cents"),
      community: sumInt(rows, "community_gross_cents"),
      rc: sumInt(rows, "revenuecat_gross_cents"),
      rcDaysKnown: rcKnownRows.length,
      total: allRcKnown ? sumInt(rows, "stripe_gross_cents") + sumInt(rows, "revenuecat_gross_cents") : null,
      newUsers: sumInt(rows, "new_users"),
      workouts: sumInt(rows, "workouts"),
      cancellations: sumInt(rows, "cancellations"),
      churnedSubs: sumInt(rows, "churned_subs"),
      netSubs: sumInt(rows, "net_subs"),
      communityJoins: sumInt(rows, "community_joins"),
    };
  }, [rows, rcKnownRows, hasRows]);

  const columns: Column<DailyRow>[] = useMemo(
    () => [
      {
        key: "date",
        header: "Date",
        align: "left",
        sortValue: (r) => Date.parse(`${r.date}T00:00:00Z`),
        render: (r) => <span className="whitespace-nowrap">{dayLabel(r.date)}</span>,
      },
      {
        key: "rc",
        header: "RevenueCat $",
        align: "right",
        sortValue: (r) => r.revenuecat_gross_cents ?? -1,
        render: (r) => (r.revenuecat_gross_cents === null ? "—" : fmtMoney(r.revenuecat_gross_cents, { cents: true })),
      },
      {
        key: "rc_count",
        header: "RC sales #",
        align: "right",
        render: () => "—",
      },
      {
        key: "stripe",
        header: "Stripe $",
        align: "right",
        sortValue: (r) => r.stripe_gross_cents,
        render: (r) => fmtMoney(r.stripe_gross_cents, { cents: true }),
      },
      {
        key: "stripe_count",
        header: "Stripe #",
        align: "right",
        sortValue: (r) => r.stripe_sales_count,
        render: (r) => fmtNum(r.stripe_sales_count),
      },
      {
        key: "community",
        header: "Community $",
        align: "right",
        sortValue: (r) => r.community_gross_cents,
        render: (r) => fmtMoney(r.community_gross_cents, { cents: true }),
      },
      {
        key: "total",
        header: "Total $",
        align: "right",
        sortValue: (r) => r.total_cents ?? -1,
        render: (r) => (r.total_cents === null ? "—" : fmtMoney(r.total_cents, { cents: true })),
      },
      {
        key: "new_users",
        header: "New users",
        align: "right",
        sortValue: (r) => r.new_users,
        render: (r) => fmtNum(r.new_users),
      },
      { key: "dau", header: "DAU", align: "right", sortValue: (r) => r.dau, render: (r) => fmtNum(r.dau) },
      {
        key: "activated",
        header: "Activated",
        align: "right",
        sortValue: (r) => r.activated,
        render: (r) => fmtNum(r.activated),
      },
      {
        key: "workouts",
        header: "Workouts",
        align: "right",
        sortValue: (r) => r.workouts,
        render: (r) => fmtNum(r.workouts),
      },
      {
        key: "cancellations",
        header: "Cancellations",
        align: "right",
        sortValue: (r) => r.cancellations,
        render: (r) => (r.cancellations > 0 ? <Badge tone="bad">{r.cancellations}</Badge> : "0"),
      },
      {
        key: "churned_subs",
        header: "Churned subs",
        align: "right",
        sortValue: (r) => r.churned_subs,
        render: (r) => (r.churned_subs > 0 ? <Badge tone="bad">{r.churned_subs}</Badge> : "0"),
      },
      {
        key: "net_subs",
        header: "Net subs",
        align: "right",
        sortValue: (r) => r.net_subs,
        render: (r) =>
          r.net_subs < 0 ? (
            <Badge tone="bad">{r.net_subs}</Badge>
          ) : r.net_subs > 0 ? (
            <Badge tone="good">+{r.net_subs}</Badge>
          ) : (
            "0"
          ),
      },
      {
        key: "community_joins",
        header: "Community joins",
        align: "right",
        sortValue: (r) => r.community_joins,
        render: (r) => fmtNum(r.community_joins),
      },
    ],
    [],
  );

  const communityRevenueColumns: Column<CommunityRevenueRow>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Community",
        align: "left",
        sortValue: (r) => r.name,
        render: (r) => (
          <span className="font-medium text-text-primary">
            {r.name}
            {r.is_default ? <span className="ml-1 text-xs text-text-muted">(default)</span> : null}
          </span>
        ),
      },
      {
        key: "coach",
        header: "Creator / coach",
        align: "left",
        sortValue: (r) => r.coach_name ?? "",
        render: (r) => r.coach_name ?? "—",
      },
      {
        key: "revenue_window",
        header: "Revenue (window)",
        align: "right",
        sortValue: (r) => r.revenue_window_cents,
        render: (r) => fmtMoney(r.revenue_window_cents, { cents: true }),
      },
      {
        key: "revenue_yesterday",
        header: "Revenue (yesterday)",
        align: "right",
        sortValue: (r) => r.revenue_yesterday_cents,
        render: (r) => fmtMoney(r.revenue_yesterday_cents, { cents: true }),
      },
      {
        key: "paying_members",
        header: "Paying members",
        align: "right",
        sortValue: (r) => r.paying_members ?? -1,
        render: (r) => (r.paying_members === null ? "—" : fmtNum(r.paying_members)),
      },
      {
        key: "spark",
        header: "Daily revenue",
        align: "right",
        width: "140px",
        render: (r) =>
          r.revenue_sparkline.length > 1 ? (
            <div className="w-32">
              <Sparkline values={r.revenue_sparkline} />
            </div>
          ) : (
            "—"
          ),
      },
    ],
    [],
  );

  const communityJoinColumns: Column<CommunityJoinRow>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Community",
        align: "left",
        sortValue: (r) => r.name,
        render: (r) => <span className="font-medium text-text-primary">{r.name}</span>,
      },
      {
        key: "coach",
        header: "Creator / coach",
        align: "left",
        sortValue: (r) => r.coach_name ?? "",
        render: (r) => r.coach_name ?? "—",
      },
      {
        key: "members_total",
        header: "Members",
        align: "right",
        sortValue: (r) => r.members_total,
        render: (r) => fmtNum(r.members_total),
      },
      {
        key: "joined_today",
        header: "Today",
        align: "right",
        sortValue: (r) => r.joined_today,
        render: (r) => fmtNum(r.joined_today),
      },
      {
        key: "joined_7d",
        header: "Last 7d",
        align: "right",
        sortValue: (r) => r.joined_7d,
        render: (r) => fmtNum(r.joined_7d),
      },
      {
        key: "joined_window",
        header: "Window",
        align: "right",
        sortValue: (r) => r.joined_window,
        render: (r) => fmtNum(r.joined_window),
      },
      {
        key: "converted",
        header: "Converted %",
        align: "right",
        sortValue: (r) => r.converted_share_pct ?? -1,
        render: (r) => fmtPct(r.converted_share_pct),
      },
      {
        key: "spark",
        header: "Join trend",
        align: "right",
        width: "140px",
        render: (r) =>
          r.join_sparkline.length > 1 ? (
            <div className="w-32">
              <Sparkline values={r.join_sparkline} />
            </div>
          ) : (
            "—"
          ),
      },
    ],
    [],
  );

  const rc = data?.revenuecat;
  const stripe = data?.stripe;

  const signupsCmp = yesterdayVsAvg(rows, "new_users");
  // DAU alone averages only over days it could be measured — migration 212
  // started writing user_daily_activity on 30 Jul, and the zeros before that
  // are an absent table, not an empty app.
  const dauCmp = yesterdayVsAvg(rows, "dau", 7, { sinceFirstNonZero: true });
  const activatedCmp = yesterdayVsAvg(rows, "activated");
  const workoutsCmp = yesterdayVsAvg(rows, "workouts");
  const cancellationsCmp = yesterdayVsAvg(rows, "cancellations");
  const churnedCmp = yesterdayVsAvg(rows, "churned_subs");
  const failedPaymentsCmp = yesterdayVsAvg(rows, "failed_payments");

  const churnRateSeries: SeriesPoint[] = useMemo(
    () =>
      rows.map((r) => {
        const denom = r.churned_subs + r.new_subs;
        const pct = denom > 0 ? (r.churned_subs / denom) * 100 : 0;
        return { label: dayLabel(r.date), value: Math.round(pct * 10) / 10 };
      }),
    [rows],
  );

  const churnShareYesterdayPct: number | null = useMemo(() => {
    if (rows.length < 2) return null;
    const y = rows[rows.length - 2];
    const denom = y.churned_subs + y.new_subs;
    return denom > 0 ? (y.churned_subs / denom) * 100 : 0;
  }, [rows]);

  /* ── briefing-only presentation values (no new metric derivations) ──── */

  const [showDetail, setShowDetail] = useState(false);

  // Most-severe-first, capped at 3 — the "something happened yesterday" line.
  const topAlerts = useMemo(() => {
    const alerts = data?.alerts ?? [];
    return [...alerts].sort((a, b) => (a.tone === "bad" ? 0 : 1) - (b.tone === "bad" ? 0 : 1)).slice(0, 3);
  }, [data]);

  // Combined daily revenue (Stripe + RevenueCat) for the single briefing chart.
  const totalRevenueSeries: SeriesPoint[] = useMemo(
    () =>
      rows.map((r) => ({
        label: dayLabel(r.date),
        value: (Number(r.stripe_gross_cents) || 0) + (Number(r.revenuecat_gross_cents) || 0),
      })),
    [rows],
  );

  // `total_cents` is already the combined, RC-availability-aware figure (null
  // when RC wasn't fetched for that day) — reuse it via the existing helper
  // rather than deriving a new one.
  const revenueCmp = yesterdayVsAvg(rows, "total_cents");
  const communityJoinsCmp = yesterdayVsAvg(rows, "community_joins");

  const yesterdayRow: DailyRow | null = rows.length >= 2 ? rows[rows.length - 2] : null;
  const revenueYesterdayIsStripeOnly = yesterdayRow ? yesterdayRow.revenuecat_gross_cents === null : false;
  // Never silently understate: fall back to Stripe-only (flagged in `sub`)
  // rather than showing the null-coerced-to-zero figure the raw helper would.
  const revenueYesterdayValue: number | null = yesterdayRow
    ? yesterdayRow.total_cents !== null
      ? yesterdayRow.total_cents
      : yesterdayRow.stripe_gross_cents
    : null;

  // Condensed 8-column view of the same ledger columns/render logic above —
  // no new column logic, just a curated subset + relabelled "Total $" header.
  const briefingColumns: Column<DailyRow>[] = useMemo(() => {
    const byKey = new Map(columns.map((c) => [c.key, c] as const));
    const pick = (key: string): Column<DailyRow> => byKey.get(key)!;
    const totalCol = pick("total");
    return [
      pick("date"),
      { ...totalCol, header: "Revenue $" },
      pick("stripe"),
      pick("rc"),
      pick("new_users"),
      pick("dau"),
      pick("workouts"),
      pick("cancellations"),
    ];
  }, [columns]);

  return (
    <BoardSection
      id="board-daily"
      title="Daily ledger"
      description="Where the company stands, and what happened yesterday."
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="The daily ledger isn't available yet."
        unavailableHint={data?.unavailable_reason}
      >
        {data ? (
          <>
            {data.degraded ? (
              <div className="space-y-4">
                <Callout tone="warn" title="Running in degraded mode">
                  {data.degraded_reason ??
                    "board_daily_metrics migration hasn't been applied yet; showing snapshot totals only."}
                </Callout>
                <TileGrid cols={4}>
                  <Kpi
                    label="Stripe MRR (snapshot)"
                    value={fmtMoney(data.stripe_snapshot?.mrr_cents ?? null, { cents: true })}
                    sub={data.stripe_snapshot?.active_subscriptions != null ? `${fmtNum(data.stripe_snapshot.active_subscriptions)} active subs` : undefined}
                    definition="Point-in-time snapshot from admin_stripe_metrics (Stripe Analytics API) — not a daily time series. Available pre-migration only as a stopgap."
                  />
                  <Kpi
                    label="Stripe 7d gross volume"
                    value={fmtMoney(data.stripe_snapshot?.gross_volume_7d_cents ?? null, { cents: true })}
                    definition="Trailing 7-day snapshot from admin_stripe_metrics, not day-by-day."
                  />
                  <Kpi
                    label="RevenueCat MRR (snapshot)"
                    value={fmtMoney(data.revenuecat_snapshot?.mrr_cents ?? null, { cents: true })}
                    sub={data.revenuecat_snapshot?.active_subscriptions != null ? `${fmtNum(data.revenuecat_snapshot.active_subscriptions)} active subs` : undefined}
                    definition="Point-in-time snapshot from admin_revenuecat_metrics (RC Charts API) — not a daily time series. Available pre-migration only as a stopgap."
                  />
                  <Kpi
                    label="RevenueCat 7d revenue"
                    value={fmtMoney(data.revenuecat_snapshot?.revenue_7d_cents ?? null, { cents: true })}
                    definition="Trailing 7-day snapshot from admin_revenuecat_metrics, not day-by-day."
                  />
                </TileGrid>
              </div>
            ) : null}

            {/* ── Alerts — the "something happened yesterday" lines ───────── */}
            {topAlerts.map((a, i) => (
              <Callout key={i} tone={a.tone} title={a.title}>
                {a.body}
              </Callout>
            ))}

            {/* ── Where we stand — the company, not just yesterday ────────── */}
            {exec?.available ? (
              <div>
                <SubHead
                  title="Where we stand"
                  hint={`Company totals over the same ${days}-day window. Full detail on the Executive tab.`}
                />
                {execHeadlines.length ? (
                  <p className="mb-3 text-sm leading-relaxed text-text-secondary">
                    {execHeadlines.join(" ")}
                  </p>
                ) : null}
                <TileGrid cols={6}>
                  <Kpi
                    size="lg"
                    label="Total users"
                    value={fmtNum(exec.total_users)}
                    deltaPct={delta(exec.total_users, exec.prior_total_users)}
                    definition="Every profiles row, all time. The delta compares against the same count one window ago."
                  />
                  <Kpi
                    size="lg"
                    label="New users"
                    value={fmtNum(exec.new_users_window)}
                    deltaPct={delta(exec.new_users_window, exec.prior_new_users_window)}
                    spark={trailingSeries(rows, "new_users")}
                    sub="this window"
                    definition="Profiles created inside the window, against the immediately preceding window of equal length."
                  />
                  <Kpi
                    size="lg"
                    label="Activation"
                    value={fmtPct(exec.activation_rate)}
                    deltaPct={delta(exec.activation_rate, exec.prior_activation_rate)}
                    definition="Share of this window's signup cohort that logged a real workout. Excludes rest days, streak freezes and admin restores."
                  />
                  <Kpi
                    size="lg"
                    label="Paying users"
                    value={fmtNum(exec.paying_users_total)}
                    deltaPct={delta(exec.paying_users_total, exec.prior_paying_users_total)}
                    definition="Deduplicated headcount across app subscriptions and coaching entitlements — a person paying for both is counted once, so this is not the sum of the two."
                  />
                  <Kpi
                    size="lg"
                    label="Coaching MRR"
                    value={fmtMoney(exec.coaching_mrr_cents, { cents: true, compact: true })}
                    definition="Active coaching entitlements priced at their offer's list price, monthly-normalised. Point-in-time, so no prior-period delta exists to compare against. Per-coach breakdown, including clients whose price we cannot resolve, is on the Coaching tab."
                  />
                  <Kpi
                    size="lg"
                    label="Workouts"
                    value={fmtNum(exec.workouts_window)}
                    deltaPct={delta(exec.workouts_window, exec.prior_workouts_window)}
                    spark={trailingSeries(rows, "workouts")}
                    sub="this window"
                    definition="Real completed workouts inside the window. Synthetic rows (rest day, streak freeze, admin restore) are excluded."
                  />
                </TileGrid>
              </div>
            ) : null}

            {/* ── Briefing: Yesterday, one revenue chart, condensed ledger ─── */}
            {hasRows ? (
              <>
                <div>
                  <SubHead
                    title="Yesterday"
                    hint="UTC calendar day before today; today itself is still partial and excluded from these six. vs. trailing 7-day average."
                  />
                  <TileGrid cols={6}>
                    <Kpi
                      label="Revenue"
                      spark={trailingSeries(rows, "total_cents")}
                      value={fmtMoney(revenueYesterdayValue, { cents: true })}
                      deltaPct={delta(revenueYesterdayValue, revenueCmp.avg)}
                      sub={
                        revenueYesterdayIsStripeOnly
                          ? "Stripe only — RevenueCat not fetched for this day"
                          : "vs 7d avg"
                      }
                      definition="Stripe gross (coaching_transactions) + RevenueCat gross (Charts API) for the UTC calendar day before today. Falls back to Stripe-only, flagged above, on any day RevenueCat wasn't fetched — never a silent understatement."
                    />
                    <Kpi
                      label="New users"
                      spark={trailingSeries(rows, "new_users")}
                      value={fmtNum(signupsCmp.yesterday)}
                      deltaPct={delta(signupsCmp.yesterday, signupsCmp.avg)}
                      sub={`7d avg: ${fmtNum(signupsCmp.avg)}`}
                      definition="New profiles rows on the UTC calendar day before today, vs. the trailing 7-completed-day average."
                    />
                    <Kpi
                      label="DAU"
                      spark={trailingSeries(rows, "dau")}
                      value={fmtNum(dauCmp.yesterday)}
                      // With one measured day the average IS yesterday, so a
                      // delta would compare the number to itself and print 0%.
                      deltaPct={dauCmp.days >= 2 ? delta(dauCmp.yesterday, dauCmp.avg) : null}
                      sub={
                        dauCmp.days >= 7
                          ? `7d avg: ${fmtNum(dauCmp.avg)}`
                          : `${dauCmp.days} day${dauCmp.days === 1 ? "" : "s"} of history so far`
                      }
                      definition="Distinct user_daily_activity rows for the UTC day before today. The comparison averages only days this could be measured — migration 212 began writing that table on 30 Jul, and the zeros before it are an absent table, not an idle app. Until seven days accumulate the label says how many it actually has."
                    />
                    <Kpi
                      label="Workouts"
                      spark={trailingSeries(rows, "workouts")}
                      value={fmtNum(workoutsCmp.yesterday)}
                      deltaPct={delta(workoutsCmp.yesterday, workoutsCmp.avg)}
                      sub={`7d avg: ${fmtNum(workoutsCmp.avg)}`}
                      definition="Real (non rest-day/streak-freeze/admin-restore) completed_workouts rows on the UTC day before today, vs. the trailing 7-day average."
                    />
                    <Kpi
                      label="Cancellations"
                      spark={trailingSeries(rows, "cancellations")}
                      value={fmtNum(cancellationsCmp.yesterday)}
                      deltaPct={delta(cancellationsCmp.yesterday, cancellationsCmp.avg)}
                      higherIsBetter={false}
                      sub={`7d avg: ${fmtNum(cancellationsCmp.avg)}`}
                      definition="cancellation_feedback rows (wants_cancellation = true) on the UTC day before today, vs. the trailing 7-day average."
                    />
                    <Kpi
                      label="Community joins"
                      spark={trailingSeries(rows, "community_joins")}
                      value={fmtNum(communityJoinsCmp.yesterday)}
                      deltaPct={delta(communityJoinsCmp.yesterday, communityJoinsCmp.avg)}
                      sub={`7d avg: ${fmtNum(communityJoinsCmp.avg)}`}
                      definition="coaching_community_members rows (role = 'client') created on the UTC day before today, vs. the trailing 7-day average."
                    />
                  </TileGrid>
                </div>

                <div>
                  <SubHead
                    title="Revenue"
                    hint={`RevenueCat is fetched live for only the most recent ${data.revenuecat?.fetch_cap_days ?? "N"} days — older days read — (unavailable), never $0.`}
                  />
                  <BarSeries points={totalRevenueSeries} valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })} />
                  <p className="mt-2 text-xs text-text-muted">
                    Window total {fmtMoney(totals.total, { cents: true })} —{" "}
                    {fmtMoney(totals.rc, { cents: true })} RevenueCat ({totals.rcDaysKnown}/{rows.length} days
                    fetched), {fmtMoney(totals.stripe, { cents: true })} Stripe.
                  </p>
                </div>

                <div>
                  <SubHead title="The ledger" hint="Most recent 14 days — every column sortable, full ledger below" />
                  <DataTable
                    columns={briefingColumns}
                    rows={rows}
                    rowKey={(r) => r.date}
                    initialSort={{ key: "date", dir: "desc" }}
                    maxRows={14}
                    emptyLabel="No days in this window yet."
                  />
                </div>
              </>
            ) : null}

            <div>
              <button
                type="button"
                onClick={() => setShowDetail((v) => !v)}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text-muted transition hover:text-text-primary"
              >
                {showDetail ? "Hide full detail" : "Show full detail"}
              </button>
            </div>

            {showDetail ? (
              <>
                {/* ── Full ledger (all columns, full window) ────────────────── */}
                <div>
                  <SubHead title="The ledger — full detail" hint="Every numeric column is sortable — click a header" />
                  <DataTable
                    columns={columns}
                    rows={rows}
                    rowKey={(r) => r.date}
                    initialSort={{ key: "date", dir: "desc" }}
                    maxRows={400}
                    emptyLabel="No days in this window yet."
                  />
                </div>

                {/* ── A. Totals strip ────────────────────────────────────────── */}
                {hasRows ? (
                  <div>
                    <SubHead title="Window totals" hint={`${data.window_start ?? "—"} → ${data.window_end ?? "—"}`} />
                    <TileGrid cols={5}>
                      <Kpi
                        label="Stripe $ (window)"
                        value={fmtMoney(totals.stripe, { cents: true })}
                        definition="Sum of coaching_transactions.gross_cents - refunded_cents across the selected window (paid + partially_refunded only, usd only). UTC calendar days."
                      />
                      <Kpi
                        label="RevenueCat $ (window)"
                        value={totals.rcDaysKnown > 0 ? fmtMoney(totals.rc, { cents: true }) : "—"}
                        sub={`${totals.rcDaysKnown}/${rows.length} days fetched from RC`}
                        definition="Sum of the RevenueCat Charts API per-day gross figures actually fetched in this window (see the section note above) — a lower bound if fewer than the full window was fetched."
                      />
                      <Kpi
                        label="Community $ (window)"
                        value={fmtMoney(totals.community, { cents: true })}
                        definition="The subset of Stripe $ attributable to a creator community (see Section C below for the attribution path). Unattributed coaching revenue is shown separately, never folded in here."
                      />
                      <Kpi
                        label="Total $ (window)"
                        value={totals.total === null ? "—" : fmtMoney(totals.total, { cents: true })}
                        definition="Stripe $ + RevenueCat $. Shown as — if RevenueCat wasn't fetched for every day in the window, rather than silently understating the total."
                      />
                      <Kpi
                        label="New users"
                        value={fmtNum(totals.newUsers)}
                        definition="Sum of profiles rows created per UTC day across the window."
                      />
                      <Kpi
                        label="Workouts"
                        value={fmtNum(totals.workouts)}
                        definition="Sum of real (non rest-day / streak-freeze / admin-restore) completed_workouts rows per day."
                      />
                      <Kpi
                        label="Cancellations"
                        value={fmtNum(totals.cancellations)}
                        higherIsBetter={false}
                        definition="Sum of cancellation_feedback rows (wants_cancellation = true) per day."
                      />
                      <Kpi
                        label="Churned subs"
                        value={fmtNum(totals.churnedSubs)}
                        higherIsBetter={false}
                        definition="Sum of daily churn events (same pro + coaching definitions as the Churn section) across the window."
                      />
                      <Kpi
                        label="Net subs"
                        value={fmtNum(totals.netSubs)}
                        definition="New subscriptions (RevenueCat row creation + coaching_entitlements grants) minus churned subs, summed across the window."
                      />
                      <Kpi
                        label="Community joins"
                        value={fmtNum(totals.communityJoins)}
                        definition="Sum of coaching_community_members rows (role = 'client') created per day across the window."
                      />
                    </TileGrid>
                  </div>
                ) : null}

                {/* ── B. Per-provider daily sales ─────────────────────────────── */}
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
              <div>
                <SubHead title="RevenueCat (app subscriptions)" hint="Fetched live per day, most recent days only" />
                {rc && !rc.available ? (
                  <Callout tone="warn" title="RevenueCat daily $ unavailable">
                    {rc.note ?? "RevenueCat Charts API is not configured or returned no data."}
                  </Callout>
                ) : null}
                <BarSeries points={rcSeries} valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })} />
                <div className="mt-4">
                  <TileGrid cols={5}>
                    <Kpi
                      label="Yesterday"
                      value={rc?.yesterday_cents == null ? "—" : fmtMoney(rc.yesterday_cents, { cents: true })}
                      definition="RevenueCat Charts API gross (proceeds) revenue for the UTC calendar day before today, fetched live per admin page load — RevenueCat has no purchase ledger in Postgres to query instead."
                    />
                    <Kpi
                      label="Today so far"
                      value={rc?.today_so_far_cents == null ? "—" : fmtMoney(rc.today_so_far_cents, { cents: true })}
                      sub="Partial — still accumulating"
                      definition="Same source as Yesterday, for the still-in-progress UTC day."
                    />
                    <Kpi
                      label="7-day average"
                      value={rc?.avg7d_cents == null ? "—" : fmtMoney(rc.avg7d_cents, { cents: true })}
                      deltaPct={delta(rc?.avg7d_cents ?? null, rc?.prior_avg7d_cents ?? null)}
                      definition="Average of the RevenueCat days actually fetched in the trailing 7 completed days (excludes today)."
                    />
                    <Kpi
                      label="30-day total"
                      value={rc?.total30d_cents == null ? "—" : fmtMoney(rc.total30d_cents, { cents: true })}
                      deltaPct={delta(rc?.total30d_cents ?? null, rc?.prior_total30d_cents ?? null)}
                      sub={rc ? `${rc.days_with_data_last30}/30 days fetched` : undefined}
                      definition="Sum of the trailing 30 completed days RevenueCat data was actually fetched for — a lower bound if the fetch cap or an API error meant fewer than 30 days came back."
                    />
                    <Kpi
                      label="Month to date"
                      value={rc?.mtd_cents == null ? "—" : fmtMoney(rc.mtd_cents, { cents: true })}
                      sub="Includes today's partial revenue"
                      definition="Sum of fetched RevenueCat days from the 1st of the current UTC month through today."
                    />
                  </TileGrid>
                </div>
              </div>

              <div>
                <SubHead title="Stripe (coaching)" hint="Full history — real Postgres ledger" />
                <BarSeries points={stripeSeries} valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })} />
                <div className="mt-4">
                  <TileGrid cols={5}>
                    <Kpi
                      label="Yesterday"
                      value={fmtMoney(stripe?.stripe_yesterday_cents ?? null, { cents: true })}
                      deltaPct={delta(stripe?.stripe_yesterday_cents ?? null, stripe?.stripe_prior_yesterday_cents ?? null)}
                      definition="coaching_transactions gross - refunded (paid + partially_refunded, usd) for the UTC calendar day before today."
                    />
                    <Kpi
                      label="Today so far"
                      value={fmtMoney(stripe?.stripe_today_so_far_cents ?? null, { cents: true })}
                      sub="Partial — still accumulating"
                      definition="Same source as Yesterday, for the still-in-progress UTC day."
                    />
                    <Kpi
                      label="7-day average"
                      value={fmtMoney(stripe?.stripe_avg7d_cents ?? null, { cents: true })}
                      deltaPct={delta(stripe?.stripe_avg7d_cents ?? null, stripe?.stripe_prior_avg7d_cents ?? null)}
                      definition="Average daily Stripe gross over the trailing 7 completed days (excludes today), vs. the 7 days before that."
                    />
                    <Kpi
                      label="30-day total"
                      value={fmtMoney(stripe?.stripe_total30d_cents ?? null, { cents: true })}
                      deltaPct={delta(stripe?.stripe_total30d_cents ?? null, stripe?.stripe_prior_total30d_cents ?? null)}
                      sub="Trailing 30 completed days, excludes today"
                      definition="Sum of Stripe gross over the trailing 30 completed UTC days, independent of the window selector above."
                    />
                    <Kpi
                      label="Month to date"
                      value={fmtMoney(stripe?.stripe_mtd_cents ?? null, { cents: true })}
                      deltaPct={delta(stripe?.stripe_mtd_cents ?? null, stripe?.stripe_prior_mtd_cents ?? null)}
                      sub="Includes today's partial revenue"
                      definition="Sum of Stripe gross from the 1st of the current UTC month through today (unlike the 30-day tile, this one includes today)."
                    />
                  </TileGrid>
                </div>
              </div>
            </div>

            {/* ── C. Community-specific sales ─────────────────────────────── */}
            <div>
              <SubHead title="Community-specific sales" hint="Attribution path below — no other board section covers this" />
              <p className="mb-3 text-sm text-text-secondary">
                Attribution: a coaching_transactions row is matched to the coach&apos;s
                offer-linked community if one exists, else their default community
                (is_default = true). A coach with neither has ALL of their revenue in
                the <span className="font-semibold text-text-primary">Unattributed</span> row
                below — it is never dropped and never spread across coaches who do
                have a community.{" "}
                {data.unattributed_window_cents !== undefined && data.community_window_cents !== undefined ? (
                  <>
                    In this window:{" "}
                    <span className="font-semibold text-text-primary">
                      {fmtMoney(data.unattributed_window_cents, { cents: true })}
                    </span>{" "}
                    of{" "}
                    {fmtMoney((data.unattributed_window_cents ?? 0) + (data.community_window_cents ?? 0), {
                      cents: true,
                    })}{" "}
                    coaching revenue is Unattributed.
                  </>
                ) : null}
              </p>
              <BarSeries points={communitySeries} valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })} />
              <div className="mt-4">
                <DataTable
                  columns={communityRevenueColumns}
                  rows={data.community_revenue_rows ?? []}
                  rowKey={(r) => r.id}
                  initialSort={{ key: "revenue_window", dir: "desc" }}
                  emptyLabel="No community-attributed revenue in this window."
                />
                {data.communities_by_revenue_total !== undefined && (data.community_revenue_rows?.length ?? 0) > 0 ? (
                  <p className="mt-2 text-xs text-text-muted">
                    Showing top {(data.community_revenue_rows?.length ?? 1) - 1} of {data.communities_by_revenue_total}{" "}
                    communities with revenue in this window, plus Unattributed.
                  </p>
                ) : null}
              </div>
            </div>

            {/* ── D. Joins per creator community ──────────────────────────── */}
            <div>
              <SubHead title="Joins per creator community" hint="CEO item 6 — no other board section covers this" />
              <BarSeries points={joinsSeries} />
              <div className="mt-4 grid grid-cols-1 gap-8 lg:grid-cols-2">
                <div>
                  <p className="mb-2 text-xs text-text-muted">Ranked by joins in this window</p>
                  <RankedBars
                    rows={(data.community_join_rows ?? []).map((r) => ({
                      label: `${r.name}${r.coach_name ? ` — ${r.coach_name}` : ""}`,
                      value: r.joined_window,
                      sub: r.converted_share_pct !== null ? `${fmtPct(r.converted_share_pct)} converted` : undefined,
                    }))}
                    emptyLabel="No community joins in this window."
                  />
                </div>
                <DataTable
                  columns={communityJoinColumns}
                  rows={data.community_join_rows ?? []}
                  rowKey={(r) => r.id}
                  initialSort={{ key: "joined_window", dir: "desc" }}
                  emptyLabel="No community joins in this window."
                />
              </div>
              {data.communities_by_joins_total !== undefined && (data.community_join_rows?.length ?? 0) > 0 ? (
                <p className="mt-2 text-xs text-text-muted">
                  Showing {data.community_join_rows?.length} of {data.communities_by_joins_total} communities with
                  joins in this window. &quot;Converted %&quot; = distinct joining clients with an active coaching
                  entitlement ÷ all distinct joining clients.
                </p>
              ) : null}
            </div>

            {/* ── E. Daily user metrics ───────────────────────────────────── */}
            <div>
              <SubHead title="Daily user metrics" hint="Yesterday vs. 7-day average" />
              <TileGrid cols={4}>
                <Kpi
                  label="Signups yesterday"
                  value={fmtNum(signupsCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(signupsCmp.avg)}`}
                  definition="New profiles rows on the UTC calendar day before today, vs. the trailing 7-completed-day average."
                />
                <Kpi
                  label="DAU yesterday"
                  value={fmtNum(dauCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(dauCmp.avg)}`}
                  definition="Distinct user_daily_activity rows for the UTC day before today, vs. the trailing 7-day average."
                />
                <Kpi
                  label="Activations yesterday"
                  value={fmtNum(activatedCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(activatedCmp.avg)}`}
                  definition="Users whose FIRST-EVER real workout fell on the UTC day before today, vs. the trailing 7-day average."
                />
                <Kpi
                  label="Workouts yesterday"
                  value={fmtNum(workoutsCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(workoutsCmp.avg)}`}
                  definition="Real (non rest-day/streak-freeze/admin-restore) completed_workouts rows on the UTC day before today, vs. the trailing 7-day average."
                />
              </TileGrid>
              <div className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="mb-1 text-xs text-text-muted">Signups</p>
                  <BarSeries points={signupsSeries} height={90} />
                </div>
                <div>
                  <p className="mb-1 text-xs text-text-muted">DAU</p>
                  <BarSeries points={dauSeries} height={90} />
                </div>
                <div>
                  <p className="mb-1 text-xs text-text-muted">Activations</p>
                  <BarSeries points={activatedSeries} height={90} />
                </div>
                <div>
                  <p className="mb-1 text-xs text-text-muted">Workouts</p>
                  <BarSeries points={workoutsSeries} height={90} />
                </div>
              </div>
            </div>

            {/* ── F. Daily churn metrics ──────────────────────────────────── */}
            <div>
              <SubHead
                title="Daily churn metrics"
                hint="Time series + yesterday-vs-average only — see the Churn section for the deep dive"
              />
              <TileGrid cols={4}>
                <Kpi
                  label="Cancellations yesterday"
                  value={fmtNum(cancellationsCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(cancellationsCmp.avg)}`}
                  higherIsBetter={false}
                  definition="cancellation_feedback rows (wants_cancellation = true) on the UTC day before today, vs. the trailing 7-day average."
                />
                <Kpi
                  label="Churned subs yesterday"
                  value={fmtNum(churnedCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(churnedCmp.avg)}`}
                  higherIsBetter={false}
                  definition="Same pro + coaching churn-event definitions as the Churn section, bucketed to the UTC day before today, vs. the trailing 7-day average."
                />
                <Kpi
                  label="Failed payments yesterday"
                  value={fmtNum(failedPaymentsCmp.yesterday)}
                  sub={`7d avg: ${fmtNum(failedPaymentsCmp.avg)}`}
                  higherIsBetter={false}
                  definition="coaching_stripe_events with type = invoice.payment_failed (a real event log) PLUS subscription_state rows whose last_event_type = BILLING_ISSUE (RevenueCat proxy — subscription_state is a current-state mirror, so this proxy under-counts a user with more than one billing failure before their next webhook event)."
                />
                <Kpi
                  label="Churn share yesterday"
                  value={fmtPct(churnShareYesterdayPct)}
                  higherIsBetter={false}
                  definition="Churned ÷ (New + Churned) subscription events on the UTC day before today. This is a same-day-events ratio, NOT the stock-based churn rate on the Churn section (which divides by the active subscriber base) — read it as 'what share of yesterday's subscription changes were losses.'"
                />
              </TileGrid>
              <div className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="mb-1 text-xs text-text-muted">Cancellations</p>
                  <BarSeries points={cancellationsSeries} tone="bad" height={90} />
                </div>
                <div>
                  <p className="mb-1 text-xs text-text-muted">Churned subs</p>
                  <BarSeries points={churnedSeries} tone="bad" height={90} />
                </div>
                <div>
                  <p className="mb-1 text-xs text-text-muted">Failed payments</p>
                  <BarSeries points={failedPaymentsSeries} tone="warn" height={90} />
                </div>
                <div>
                  <p className="mb-1 text-xs text-text-muted">Churn share (%)</p>
                  <BarSeries points={churnRateSeries} tone="warn" height={90} valueFormat={(v) => fmtPct(v)} />
                </div>
              </div>

              <div className="mt-4">
                <SubHead title="Top cancellation reasons" hint="This window only" />
                <RankedBars
                  rows={(data.cancellation_reasons ?? []).map((r, i) => ({
                    label: r.label,
                    value: r.count,
                    sub: r.share !== null ? `${fmtPct(r.share)}` : undefined,
                    tone: REASON_TONE[Math.min(i, REASON_TONE.length - 1)],
                  }))}
                  emptyLabel="No cancellation feedback submitted in this window."
                />
              </div>
            </div>
              </>
            ) : null}
          </>
        ) : (
          <Unavailable label="No data yet." />
        )}
      </SectionBody>
    </BoardSection>
  );
}
