"use client";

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
import { useBoardSection } from "@/components/admin/board/useBoardSection";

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

  return (
    <BoardSection
      id="board-executive"
      title="Executive summary"
      description={`The top-line numbers an investor sees first — users, engagement, activation, revenue, and coaching GMV — over the trailing ${days} days, each compared to the immediately preceding ${days}-day window.`}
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
                    : "MAU/WAU/DAU from user_daily_activity once migration 212 has accumulated history"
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
                  definition={`Profiles created in the trailing ${days} days.`}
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

            <div>
              <SubHead title="Activation & conversion" />
              <TileGrid cols={4}>
                <Kpi
                  label="Activated users"
                  value={fmtNum(data.activated_users_window, { compact: true })}
                  deltaPct={delta(data.activated_users_window, data.prior_activated_users_window)}
                  definition={`Of the users who signed up in this ${days}-day window, how many have completed at least one workout as of today. Newer cohorts have had less time to activate than older ones.`}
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
                  definition={`Monthly value of subscriptions that started in the trailing ${days} days minus the monthly value of subscriptions cancelled/revoked in that window. An approximation — FitFo does not keep a historical MRR ledger, so "started"/"ended" use each subscription's trial/period-start and cancelled/revoked timestamps.`}
                />
                <Kpi
                  label="Coaching GMV"
                  value={fmtMoney(data.coaching_gmv_window_cents, { cents: true, compact: true })}
                  deltaPct={delta(data.coaching_gmv_window_cents, data.prior_coaching_gmv_window_cents)}
                  definition={`Gross coaching payments minus refunds, for coaching_transactions with status paid or partially_refunded, in the trailing ${days} days.`}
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
                  definition={`Rows in completed_workouts with completed_at in the trailing ${days} days.`}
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
