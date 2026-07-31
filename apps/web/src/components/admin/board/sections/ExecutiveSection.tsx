"use client";

import { useMemo } from "react";

import {
  Badge,
  BoardSection,
  Callout,
  Kpi,
  SectionBody,
  SubHead,
  TileGrid,
  delta,
  fmtMoney,
  fmtNum,
  fmtPct,
  fmtRatioPct,
  type SeriesPoint,
  type Tone,
} from "@/components/admin/board/primitives";
import {
  formatBoardWindowComparison,
  formatBoardWindowPhrase,
  isBoardAllTime,
} from "@/components/admin/board/boardWindow";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/** Company-wide user goal the growth work is steering toward. */
const USER_GOAL = 100_000;

/** Quarter-to-date vs the same elapsed number of days into the prior quarter. */
interface QtdStrip {
  quarter_start: string;
  as_of: string;
  users_qtd: number;
  users_prior_quarter_comparable: number;
  workouts_qtd: number;
  workouts_prior_quarter_comparable: number;
  coaching_revenue_qtd_cents: number;
  coaching_revenue_prior_quarter_comparable_cents: number;
}

interface ExecutiveBoardPayload {
  available: boolean;
  degraded?: boolean;
  degraded_reason?: string | null;
  /** Set on the degraded path, where paying users can only be summed, not deduped. */
  paying_users_total_upper_bound?: boolean;
  unavailable_reason?: string;
  days: number;
  source?: string;

  total_users: number | null;
  prior_total_users: number | null;
  new_users_window: number | null;
  prior_new_users_window: number | null;

  mau: number | null;
  prior_mau: number | null;
  wau: number | null;
  prior_wau: number | null;
  dau: number | null;
  prior_dau: number | null;
  dau_mau_ratio: number | null;
  prior_dau_mau_ratio: number | null;
  latest_activity_date: string | null;

  activated_users_window: number | null;
  prior_activated_users_window: number | null;
  activation_rate: number | null;
  prior_activation_rate: number | null;

  paying_app_users: number | null;
  prior_paying_app_users: number | null;
  paying_coaching_clients: number | null;
  prior_paying_coaching_clients: number | null;
  paying_users_total: number | null;
  prior_paying_users_total: number | null;
  paid_conversion_rate: number | null;
  prior_paid_conversion_rate: number | null;

  app_mrr_cents: number | null;
  coaching_mrr_cents: number | null;
  mrr_cents: number | null;
  prior_mrr_cents: number | null;
  arr_cents_implied: number | null;
  net_new_mrr_cents_window: number | null;

  coaching_gmv_window_cents: number | null;
  prior_coaching_gmv_window_cents: number | null;

  workouts_window: number | null;
  prior_workouts_window: number | null;
  active_users_window: number | null;
  workouts_per_active_user_week: number | null;
  prior_workouts_per_active_user_week: number | null;

  retained_week_rate: number | null;
  prior_retained_week_rate: number | null;

  qtd: QtdStrip | null;
  signups_series: SeriesPoint[];
  dau_series: SeriesPoint[];
  workouts_series: SeriesPoint[];

  headlines: string[];
  active_users_source?: string | null;
}

/** Cheap keyword heuristic so headline Callouts get a sensible tone without
 * the backend needing to invent a taxonomy for what is, by design, a plain
 * one-line observation. */
function headlineTone(line: string): Tone {
  const lower = line.toLowerCase();
  if (
    lower.includes("contracted") ||
    lower.includes("soft") ||
    lower.includes("needs migration") ||
    lower.includes("no history") ||
    lower.includes(" down ") ||
    lower.includes("fell")
  ) {
    return "warn";
  }
  if (lower.includes("strong") || lower.includes(" up ") || lower.includes("+$")) {
    return "good";
  }
  return "neutral";
}

function toSpark(points: SeriesPoint[] | undefined): number[] | undefined {
  if (!points || points.length < 2) return undefined;
  return points.map((p) => p.value);
}

export function ExecutiveSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<ExecutiveBoardPayload>("executive", {
    days,
  });

  const degraded = Boolean(data?.degraded);

  /**
   * How many days of app-activity history actually sit behind MAU and WAU.
   *
   * Derived from the DAU series rather than the backend: the leading run of
   * zeros is the stretch before migration 212 started writing
   * user_daily_activity, so the first non-zero day is where measurement
   * begins. Right now that is two days, which means "MAU" and "WAU" are the
   * same two days and DAU/MAU reads ~50% — a world-class stickiness number
   * that is entirely an artifact. The figures are left exactly as they are;
   * only the hint changes, so it states the span instead of alluding to a
   * migration nobody reading this board has heard of. Null when the source
   * is RevenueCat, whose window is not ours to judge.
   */
  const activityDaysCovered = useMemo(() => {
    if (!data || data.active_users_source === "revenuecat_charts_v2") return null;
    const series = data.dau_series ?? [];
    if (!series.length) return null;
    const first = series.findIndex((p) => (p.value ?? 0) > 0);
    return first === -1 ? 0 : series.length - first;
  }, [data]);

  return (
    <BoardSection
      id="board-executive"
      title="Executive summary"
      description={`The top-line numbers an investor sees first — users, engagement, activation, revenue, and coaching GMV — over ${formatBoardWindowComparison(days)}.`}
      actions={
        degraded ? (
          <Badge tone="warn">Needs migration 213</Badge>
        ) : data?.available && data.active_users_source === "revenuecat_charts_v2" ? (
          <Badge tone="neutral">Active users · RevenueCat</Badge>
        ) : data?.available && data.latest_activity_date === null ? (
          <Badge tone="warn">No daily-activity history yet</Badge>
        ) : undefined
      }
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="Executive metrics aren't available yet."
        unavailableHint={data?.unavailable_reason}
      >
        {data ? (
          <div className="space-y-8">
            {degraded && data.degraded_reason ? (
              <Callout tone="warn" title="Partial data — migration 213 not applied">
                {data.degraded_reason}
              </Callout>
            ) : null}

            {data.headlines.length > 0 ? (
              <div className="space-y-2">
                {data.headlines.map((line, i) => (
                  <Callout key={i} tone={headlineTone(line)} title={line} />
                ))}
              </div>
            ) : null}

            <div>
              <SubHead
                title="Users"
                hint={
                  data.active_users_source === "revenuecat_charts_v2"
                    ? "MAU/WAU/DAU from RevenueCat customers_active (SDK communication signal)"
                    : activityDaysCovered !== null && activityDaysCovered < 28
                      ? `MAU and WAU currently cover ${activityDaysCovered} day${
                          activityDaysCovered === 1 ? "" : "s"
                        }, not 30 and 7 — user_daily_activity started recording recently, so they are the same span and DAU/MAU is not yet stickiness`
                      : "MAU/WAU/DAU from user_daily_activity"
                }
              />
              <TileGrid cols={3}>
                <Kpi
                  label="Total users"
                  value={fmtNum(data.total_users, { compact: true })}
                  deltaPct={delta(data.total_users, data.prior_total_users)}
                  definition="Every row in profiles — all accounts ever created, whether or not they've opened the app since. Prior = total users as of the start of this window."
                />
                <Kpi
                  label="New users"
                  value={fmtNum(data.new_users_window, { compact: true })}
                  deltaPct={delta(data.new_users_window, data.prior_new_users_window)}
                  definition={`Profiles created in the ${formatBoardWindowPhrase(days)}.`}
                  spark={toSpark(data.signups_series)}
                />
                <Kpi
                  label="MAU"
                  value={fmtNum(data.mau, { compact: true })}
                  deltaPct={delta(data.mau, data.prior_mau)}
                  definition={
                    data.active_users_source === "revenuecat_charts_v2"
                      ? "RevenueCat customers_active with monthly resolution — distinct App User IDs that communicated with the SDK in the latest complete month bucket."
                      : "Distinct users with at least one user_daily_activity row in the trailing 30 days. Reads 0 until migration 212 has accumulated history."
                  }
                />
                <Kpi
                  label="WAU"
                  value={fmtNum(data.wau, { compact: true })}
                  deltaPct={delta(data.wau, data.prior_wau)}
                  definition={
                    data.active_users_source === "revenuecat_charts_v2"
                      ? "RevenueCat customers_active with weekly resolution — distinct App User IDs seen in the latest complete week bucket."
                      : "Distinct active users in the trailing 7 days, ending on the most recent day user_daily_activity has data for."
                  }
                />
                <Kpi
                  label="DAU"
                  value={fmtNum(data.dau, { compact: true })}
                  deltaPct={delta(data.dau, data.prior_dau)}
                  definition={
                    data.active_users_source === "revenuecat_charts_v2"
                      ? "RevenueCat customers_active with daily resolution — distinct App User IDs that communicated with the SDK on the latest complete day."
                      : "Distinct users active on the most recent day user_daily_activity has data for."
                  }
                  spark={toSpark(data.dau_series)}
                />
                <Kpi
                  label="Stickiness (DAU/MAU)"
                  value={fmtRatioPct(data.dau_mau_ratio)}
                  deltaPct={delta(data.dau_mau_ratio, data.prior_dau_mau_ratio)}
                  definition="DAU ÷ MAU — the share of monthly actives who show up on a typical day. Higher means more habitual usage."
                />
              </TileGrid>
            </div>

            <RoadToGoal
              totalUsers={data.total_users}
              newUsersWindow={data.new_users_window}
              priorNewUsersWindow={data.prior_new_users_window}
              days={days}
            />

            <div>
              <SubHead title="Activation & conversion" />
              <TileGrid cols={4}>
                <Kpi
                  label="Activated users"
                  value={fmtNum(data.activated_users_window, { compact: true })}
                  deltaPct={delta(data.activated_users_window, data.prior_activated_users_window)}
                  definition={`Of the users who signed up in ${formatBoardWindowPhrase(days)}, how many have completed at least one workout as of today. Newer cohorts have had less time to activate than older ones.`}
                />
                <Kpi
                  label="Activation rate"
                  value={fmtPct(data.activation_rate)}
                  deltaPct={delta(data.activation_rate, data.prior_activation_rate)}
                  definition="Activated users ÷ new users, both counted over this window's signup cohort."
                />
                <Kpi
                  label="Paying users"
                  value={fmtNum(data.paying_users_total, { compact: true })}
                  deltaPct={delta(data.paying_users_total, data.prior_paying_users_total)}
                  sub={
                    data.paying_app_users !== null || data.paying_coaching_clients !== null
                      ? `${fmtNum(data.paying_app_users)} app · ${fmtNum(data.paying_coaching_clients)} coaching`
                      : undefined
                  }
                  definition={
                    data.paying_users_total_upper_bound
                      ? "UPPER BOUND: app subscribers active in subscription_state plus access_active coaching_entitlements ROWS, summed without deduplication — a user paying for both counts twice, and a client of two coaches counts twice. Apply migration 213 for the deduplicated headcount."
                      : "Distinct paying people, deduplicated across both billing systems on one identity key (app profile id where known, else lowercased email). Counts humans, not subscriptions: a user paying for both the app and a coach counts once, and a client of two coaches counts once."
                  }
                />
                <Kpi
                  label="Paid conversion"
                  value={fmtPct(data.paid_conversion_rate, 2)}
                  deltaPct={delta(data.paid_conversion_rate, data.prior_paid_conversion_rate)}
                  definition="Paying users ÷ total registered users."
                />
              </TileGrid>
            </div>

            <div>
              <SubHead title="Revenue" hint="App subscriptions + coaching, combined" />
              <TileGrid cols={3}>
                <Kpi
                  label="App MRR"
                  value={fmtMoney(data.app_mrr_cents, { cents: true, compact: true })}
                  definition="Sum of active RevenueCat subscribers' next-charge amount, normalized to monthly (annual plans ÷ 12). Uses each subscriber's actual recorded charge, not a flat list price. Rows missing a recorded amount are excluded (undercounts rather than guesses)."
                />
                <Kpi
                  label="Coaching MRR"
                  value={fmtMoney(data.coaching_mrr_cents, { cents: true, compact: true })}
                  definition="Sum of active coaching_entitlements on a subscription offer, normalized to monthly by the offer's billing interval (coaching_offers.billing_interval)."
                />
                <Kpi
                  label="Total MRR"
                  value={fmtMoney(data.mrr_cents, { cents: true, compact: true })}
                  deltaPct={delta(data.mrr_cents, data.prior_mrr_cents)}
                  definition="App MRR + coaching MRR combined."
                />
                <Kpi
                  label="Implied ARR"
                  value={fmtMoney(data.arr_cents_implied, { cents: true, compact: true })}
                  definition="Total MRR × 12 — a run-rate projection, not booked or contracted revenue."
                />
                <Kpi
                  label="Net new MRR"
                  value={fmtMoney(data.net_new_mrr_cents_window, { cents: true, compact: true })}
                  definition={`Monthly value of subscriptions that started in the ${formatBoardWindowPhrase(days)} minus the monthly value of subscriptions cancelled/revoked in that window. An approximation — FitFo does not keep a historical MRR ledger, so "started"/"ended" use each subscription's trial/period-start and cancelled/revoked timestamps.`}
                />
                <Kpi
                  label="Coaching GMV"
                  value={fmtMoney(data.coaching_gmv_window_cents, { cents: true, compact: true })}
                  deltaPct={delta(data.coaching_gmv_window_cents, data.prior_coaching_gmv_window_cents)}
                  definition={`Gross coaching payments minus refunds, for coaching_transactions with status paid or partially_refunded, in the ${formatBoardWindowPhrase(days)}.`}
                />
              </TileGrid>
            </div>

            <div>
              <SubHead title="Workouts" />
              <TileGrid cols={3}>
                <Kpi
                  label="Workouts logged"
                  value={fmtNum(data.workouts_window, { compact: true })}
                  deltaPct={delta(data.workouts_window, data.prior_workouts_window)}
                  definition={`Rows in completed_workouts with completed_at in the ${formatBoardWindowPhrase(days)}.`}
                  spark={toSpark(data.workouts_series)}
                />
                <Kpi
                  label="Workouts / active user / week"
                  value={fmtNum(data.workouts_per_active_user_week)}
                  deltaPct={delta(
                    data.workouts_per_active_user_week,
                    data.prior_workouts_per_active_user_week,
                  )}
                  definition="Workouts logged in the window ÷ distinct active users (user_daily_activity) in the window, normalized to a 7-day pace."
                />
                <Kpi
                  label="Retained-week rate"
                  value={fmtPct(data.retained_week_rate)}
                  deltaPct={delta(data.retained_week_rate, data.prior_retained_week_rate)}
                  definition="Share of users active in the trailing 7 days who were also active in the 7 days before that."
                />
              </TileGrid>
            </div>

            {data.qtd ? (
              <div>
                <SubHead
                  title="Quarter to date"
                  hint="vs the same elapsed number of days into the prior quarter"
                />
                <TileGrid cols={3}>
                  <Kpi
                    label="Users QTD"
                    value={fmtNum(data.qtd.users_qtd, { compact: true })}
                    deltaPct={delta(data.qtd.users_qtd, data.qtd.users_prior_quarter_comparable)}
                    definition="New signups since the start of the current quarter, compared to the same number of elapsed days into the prior quarter (not the prior quarter's full total)."
                  />
                  <Kpi
                    label="Workouts QTD"
                    value={fmtNum(data.qtd.workouts_qtd, { compact: true })}
                    deltaPct={delta(
                      data.qtd.workouts_qtd,
                      data.qtd.workouts_prior_quarter_comparable,
                    )}
                    definition="completed_workouts rows since the start of the current quarter, compared to the same elapsed-day range in the prior quarter."
                  />
                  <Kpi
                    label="Coaching revenue QTD"
                    value={fmtMoney(data.qtd.coaching_revenue_qtd_cents, {
                      cents: true,
                      compact: true,
                    })}
                    deltaPct={delta(
                      data.qtd.coaching_revenue_qtd_cents,
                      data.qtd.coaching_revenue_prior_quarter_comparable_cents,
                    )}
                    definition="Net coaching_transactions revenue (coaching GMV) since the start of the current quarter. App-subscription revenue isn't included — FitFo has no historical ledger of realized subscription revenue, only current status, so a combined figure would silently omit it."
                  />
                </TileGrid>
              </div>
            ) : null}
          </div>
        ) : null}
      </SectionBody>
    </BoardSection>
  );
}

/**
 * Road to 100k — the growth target as a live projection instead of a slogan.
 *
 * Everything here is arithmetic on numbers the section already fetched, so the
 * strip can never disagree with the tiles above it. Run-rate projections need a
 * bounded window to be meaningful; on the all-time view we show only progress.
 */
function RoadToGoal({
  totalUsers,
  newUsersWindow,
  priorNewUsersWindow,
  days,
}: {
  totalUsers: number | null;
  newUsersWindow: number | null;
  priorNewUsersWindow: number | null;
  days: number;
}) {
  if (totalUsers === null || totalUsers <= 0) return null;

  const remaining = Math.max(0, USER_GOAL - totalUsers);
  const progressPct = Math.min(100, (totalUsers / USER_GOAL) * 100);
  const allTime = isBoardAllTime(days);

  const weeklyRate =
    !allTime && newUsersWindow !== null && newUsersWindow > 0 && days > 0
      ? (newUsersWindow / days) * 7
      : null;
  const weeksToGoal =
    weeklyRate !== null && remaining > 0 ? remaining / weeklyRate : null;
  const eta =
    weeksToGoal !== null && weeksToGoal < 52 * 30
      ? new Date(Date.now() + weeksToGoal * 7 * 24 * 60 * 60 * 1000)
      : null;

  return (
    <div>
      <SubHead
        title="Road to 100k users"
        hint={
          remaining === 0
            ? "Goal reached — raise the bar."
            : `${fmtNum(remaining, { compact: true })} to go`
        }
      />
      <div className="mb-3 h-2 overflow-hidden rounded-full border border-border-soft bg-surface/60">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${Math.max(progressPct, 0.5)}%` }}
        />
      </div>
      <TileGrid cols={3}>
        <Kpi
          label="Progress"
          value={`${progressPct.toFixed(progressPct < 10 ? 2 : 1)}%`}
          sub={`${fmtNum(totalUsers, { compact: true })} of ${fmtNum(USER_GOAL, { compact: true })}`}
          definition="Total profiles as a share of the 100,000-user goal."
        />
        <Kpi
          label="Signup run-rate"
          value={weeklyRate !== null ? `${fmtNum(Math.round(weeklyRate), { compact: true })}/wk` : "—"}
          deltaPct={allTime ? undefined : delta(newUsersWindow, priorNewUsersWindow)}
          sub={allTime ? "Pick a trailing window for run-rate" : undefined}
          definition={`New profiles in ${formatBoardWindowPhrase(days)}, expressed per week. The delta shows whether acquisition is accelerating (green) or slowing (red) vs the prior window.`}
        />
        <Kpi
          label="ETA at current pace"
          value={
            remaining === 0
              ? "Done"
              : eta
                ? eta.toLocaleDateString(undefined, { month: "short", year: "numeric" })
                : "—"
          }
          sub={
            remaining !== 0 && weeksToGoal !== null && weeksToGoal < 52 * 30
              ? `≈ ${fmtNum(Math.ceil(weeksToGoal), { compact: true })} weeks`
              : remaining !== 0 && weeklyRate === null
                ? "Needs a trailing window with signups"
                : undefined
          }
          definition="Straight-line projection: users remaining ÷ current weekly signup run-rate. A planning anchor, not a forecast — virality work exists to pull this date in."
        />
      </TileGrid>
    </div>
  );
}
