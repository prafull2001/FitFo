"use client";
import { formatBoardWindowPhrase } from "@/components/admin/board/boardWindow";

import { useMemo } from "react";

import {
  Badge,
  BarSeries,
  BoardSection,
  Callout,
  DataTable,
  Funnel,
  Kpi,
  RankedBars,
  SectionBody,
  SubHead,
  TileGrid,
  Unavailable,
  delta,
  fmtDuration,
  fmtMoney,
  fmtNum,
  fmtPct,
  type Column,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ─────────────────────────────── payload types ────────────────────────────── */

interface ByProviderRow {
  provider: string;
  gmv_cents?: number;
  mrr_cents?: number;
  txn_count?: number;
}

interface PlanRow {
  source: "coaching" | "app" | string;
  id: string;
  name: string;
  offer_type: string | null;
  billing_interval: string | null;
  tier: string | null;
  price_cents: number | null;
  subscribers: number;
  revenue_window_cents: number | null;
  mrr_contribution_cents: number | null;
  share_of_mrr_pct: number | null;
  churn_rate_pct: number | null;
}

interface RevenuePoint {
  bucket_start: string;
  label: string;
  gross_cents: number;
  cumulative_cents: number;
}

interface MonetizationPayload {
  available: boolean;
  degraded?: boolean;
  degraded_reason?: string;
  unavailable_reason?: string;
  days: number;

  total_mrr_cents: number;
  total_arr_cents: number;
  prior_total_mrr_cents: number | null;

  app_mrr_cents: number | null;
  app_arr_cents: number | null;
  app_active_subscriptions: number | null;
  app_active_trials: number | null;
  app_available: boolean;
  app_source: string | null;

  coaching_stripe_mrr_cents: number | null;
  coaching_stripe_arr_cents: number | null;
  coaching_stripe_active_subscriptions: number | null;
  coaching_stripe_available: boolean;

  coaching_mrr_cents: number | null;
  coaching_new_mrr_cents: number | null;
  coaching_churned_mrr_cents: number | null;
  coaching_net_new_mrr_cents: number | null;
  coaching_mrr_by_provider: ByProviderRow[];

  coaching_gmv_cents: number;
  prior_coaching_gmv_cents: number | null;
  coaching_refunded_in_gmv_cents: number;
  coaching_platform_fee_cents: number;
  coaching_net_payout_cents: number;
  coaching_take_rate_pct: number | null;
  coaching_txn_count: number;
  prior_coaching_txn_count: number | null;
  coaching_gmv_by_provider: ByProviderRow[];

  revenue_series: RevenuePoint[];

  trials_started: number;
  trials_reached_end: number;
  trials_converted: number;
  trials_still_active: number;
  trials_expired_no_convert: number;
  prior_trials_started: number | null;
  prior_trials_converted: number | null;
  trial_conversion_rate_pct: number | null;
  prior_trial_conversion_rate_pct: number | null;
  median_days_to_convert: number | null;

  plan_rows: PlanRow[];

  mau: number | null;
  paying_users_coaching: number;
  paying_users_total: number;
  arpu_cents: number | null;
  arppu_cents: number | null;
  monthly_churn_rate_pct: number | null;
  ltv_cents: number | null;

  refund_count: number;
  refund_amount_cents: number;
  refund_rate_pct: number | null;
  prior_refund_count: number | null;
  prior_refund_amount_cents: number | null;
  prior_refund_rate_pct: number | null;

  failed_payments_count: number;
  failed_payments_value_cents: number | null;
  failed_payments_source: string | null;

  discount_redemptions_count: number;
  free_grant_redemptions_count: number;
  active_discount_codes: number;
  manual_free_grants_count: number;
  pro_trial_codes_redeemed: number;
  pro_pass_codes_redeemed: number;

  escrow_held_cents: number;
  escrow_on_hold_cents: number;
  escrow_released_cents: number;
  escrow_failed_cents: number;
  escrow_released_in_window_cents: number;
}

/* ────────────────────────────────── helpers ──────────────────────────────── */

function providerLabel(provider: string): string {
  const clean = (provider || "").trim().toLowerCase();
  if (clean === "commas") return "Commas (Fanbasis)";
  if (clean === "stripe") return "Stripe";
  if (clean === "whop") return "Whop";
  return provider || "Unknown";
}

function planLabel(row: PlanRow): string {
  if (row.source === "app") return `${row.name} (app)`;
  return row.tier ? `${row.name} · ${row.tier.replace("_", " ")}` : row.name;
}

/* ─────────────────────────────────── UI ──────────────────────────────────── */

export function MonetizationSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<MonetizationPayload>("monetization", {
    days,
  });

  const revenueSeriesPoints = useMemo(
    () => (data?.revenue_series ?? []).map((p) => ({ label: p.label, value: p.gross_cents })),
    [data?.revenue_series],
  );

  const planColumns: Array<Column<PlanRow>> = [
    {
      key: "name",
      header: "Plan",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-text-primary">{planLabel(row)}</p>
          <p className="text-[11px] text-text-muted">
            {row.source === "app" ? "App · RevenueCat" : `Coaching · ${row.offer_type ?? "—"}`}
          </p>
        </div>
      ),
    },
    {
      key: "price",
      header: "Price",
      align: "right",
      sortValue: (row) => row.price_cents ?? 0,
      render: (row) =>
        row.price_cents === null ? (
          "—"
        ) : (
          <>
            {fmtMoney(row.price_cents, { cents: true })}
            <span className="ml-1 text-xs text-text-muted">/{row.billing_interval === "year" ? "yr" : "mo"}</span>
          </>
        ),
    },
    {
      key: "subscribers",
      header: "Subscribers",
      align: "right",
      sortValue: (row) => row.subscribers,
      render: (row) => fmtNum(row.subscribers),
    },
    {
      key: "mrr",
      header: "MRR contribution",
      align: "right",
      sortValue: (row) => row.mrr_contribution_cents ?? 0,
      render: (row) =>
        row.mrr_contribution_cents === null ? "—" : fmtMoney(row.mrr_contribution_cents, { cents: true }),
    },
    {
      key: "share",
      header: "Share of MRR",
      align: "right",
      sortValue: (row) => row.share_of_mrr_pct ?? 0,
      render: (row) => fmtPct(row.share_of_mrr_pct),
    },
    {
      key: "revenue",
      header: "Revenue (window)",
      align: "right",
      sortValue: (row) => row.revenue_window_cents ?? -1,
      render: (row) =>
        row.revenue_window_cents === null ? "—" : fmtMoney(row.revenue_window_cents, { cents: true }),
    },
    {
      key: "churn",
      header: "Churn rate",
      align: "right",
      sortValue: (row) => row.churn_rate_pct ?? 0,
      render: (row) => (row.churn_rate_pct === null ? "—" : fmtPct(row.churn_rate_pct)),
    },
  ];

  return (
    <BoardSection
      id="board-monetization"
      title="Monetization"
      description={`MRR/ARR, trial conversion, plan mix, refunds, ARPU, and coaching GMV — ${formatBoardWindowPhrase(days)}.`}
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="Monetization metrics are not available yet."
        unavailableHint={data?.unavailable_reason}
      >
        {data ? (
          <>
            {data.degraded ? (
              <Callout tone="warn" title="Running on a partial data set">
                {data.degraded_reason}
              </Callout>
            ) : null}

            {/* ---- MRR / ARR by line of business ---- */}
            <div>
              <SubHead title="MRR & ARR by line of business" />
              <TileGrid cols={4}>
                <Kpi
                  label="Total MRR"
                  value={fmtMoney(data.total_mrr_cents, { cents: true, compact: true })}
                  sub={`ARR ${fmtMoney(data.total_arr_cents, { cents: true, compact: true })}`}
                  definition="RevenueCat app-subscription MRR + live Stripe coaching-subscription MRR + Commas (Fanbasis) coaching MRR estimated from active entitlements × catalog price. No prior-period delta: RevenueCat and Stripe MRR are live point-in-time snapshots with no history table, so there is nothing to diff against."
                />
                <Kpi
                  label="App MRR (RevenueCat)"
                  value={
                    data.app_available
                      ? fmtMoney(data.app_mrr_cents, { cents: true, compact: true })
                      : "—"
                  }
                  sub={
                    data.app_available
                      ? `${fmtNum(data.app_active_subscriptions)} paying · ${fmtNum(data.app_active_trials)} in trial`
                      : "RevenueCat not configured"
                  }
                  definition="admin_revenuecat_metrics.get_revenuecat_business_metrics(): RevenueCat Charts API overview (or the revenuecat_users DB mirror as fallback). Trialing users are excluded from MRR."
                />
                <Kpi
                  label="Coaching MRR (Stripe, live)"
                  value={
                    data.coaching_stripe_available
                      ? fmtMoney(data.coaching_stripe_mrr_cents, { cents: true, compact: true })
                      : "—"
                  }
                  sub={
                    data.coaching_stripe_available
                      ? `${fmtNum(data.coaching_stripe_active_subscriptions)} active subs`
                      : "Stripe not configured"
                  }
                  definition="admin_stripe_metrics.get_stripe_business_metrics(): live Stripe Analytics API (or a manual active-subscription sum as fallback) for FitFo's coaching Stripe account. Reflects actual billed price including active coupons."
                />
                <Kpi
                  label="Coaching MRR (catalog basis)"
                  value={
                    data.coaching_mrr_cents === null
                      ? "—"
                      : fmtMoney(data.coaching_mrr_cents, { cents: true, compact: true })
                  }
                  sub="All providers, offer list price"
                  definition="sum(coaching_offers.amount_cents, monthly-normalized) over every access_active=true coaching_entitlements row, across Stripe + Commas. Ignores per-subscription discounts (unlike the live Stripe MRR card above) — used only to isolate new/churned MRR movement and the Commas-only slice, which have no live billing-metrics API."
                />
              </TileGrid>
            </div>

            {/* ---- Coaching MRR movement ---- */}
            <div>
              <SubHead title="Coaching MRR movement (this window)" hint="Stripe + Commas, catalog-price basis" />
              <TileGrid cols={4}>
                <Kpi
                  label="New MRR"
                  value={
                    data.coaching_new_mrr_cents === null
                      ? "—"
                      : fmtMoney(data.coaching_new_mrr_cents, { cents: true, compact: true })
                  }
                  definition="Sum of monthly-normalized offer price for every coaching_entitlements row with granted_at inside this window. Expansion/contraction cannot be isolated from this — entitlements carry no price-change history, so a plan upgrade shows as churn on the old offer plus new on the new one."
                />
                <Kpi
                  label="Churned MRR"
                  value={
                    data.coaching_churned_mrr_cents === null
                      ? "—"
                      : fmtMoney(data.coaching_churned_mrr_cents, { cents: true, compact: true })
                  }
                  higherIsBetter={false}
                  definition="Sum of monthly-normalized offer price for every coaching_entitlements row with revoked_at inside this window."
                />
                <Kpi
                  label="Net new MRR"
                  value={
                    data.coaching_net_new_mrr_cents === null
                      ? "—"
                      : fmtMoney(data.coaching_net_new_mrr_cents, { cents: true, compact: true })
                  }
                  tone={
                    data.coaching_net_new_mrr_cents !== null && data.coaching_net_new_mrr_cents < 0
                      ? "bad"
                      : "good"
                  }
                  definition="New MRR minus churned MRR for the window."
                />
                <Kpi
                  label="Monthly churn rate (assumption)"
                  value={fmtPct(data.monthly_churn_rate_pct)}
                  higherIsBetter={false}
                  definition="Churned MRR ÷ MRR at the start of the window, normalized to a 30-day month. Coaching-only — used as the LTV churn assumption because RevenueCat has no MRR-movement history to compute an app-specific rate the same way."
                />
              </TileGrid>
              {data.coaching_mrr_by_provider.length > 0 ? (
                <div className="mt-3">
                  <RankedBars
                    rows={data.coaching_mrr_by_provider.map((r) => ({
                      label: providerLabel(r.provider),
                      value: r.mrr_cents ?? 0,
                    }))}
                    valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })}
                    emptyLabel="No coaching MRR by provider yet."
                  />
                </div>
              ) : null}
            </div>

            {/* ---- Revenue time series ---- */}
            <div>
              <SubHead
                title="Coaching gross revenue"
                hint={
                  data.revenue_series.length
                    ? `Cumulative in window: ${fmtMoney(
                        data.revenue_series[data.revenue_series.length - 1]?.cumulative_cents ?? 0,
                        { cents: true, compact: true },
                      )}`
                    : undefined
                }
              />
              <BarSeries
                points={revenueSeriesPoints}
                valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })}
              />
            </div>

            {/* ---- GMV / net revenue / platform take ---- */}
            <div>
              <SubHead title="Coaching GMV, payout & platform take" />
              <TileGrid cols={4}>
                <Kpi
                  label="GMV"
                  value={fmtMoney(data.coaching_gmv_cents, { cents: true, compact: true })}
                  deltaPct={delta(data.coaching_gmv_cents, data.prior_coaching_gmv_cents)}
                  sub={`${fmtNum(data.coaching_txn_count)} transactions`}
                  definition="coaching_transactions: sum(gross_cents - refunded_cents) for status in (paid, partially_refunded), USD only. $0 rows (free trials) never reach this table — coaching_webhook_handlers only writes a row when gross_cents > 0."
                />
                <Kpi
                  label="Coach payout (net)"
                  value={fmtMoney(data.coaching_net_payout_cents, { cents: true, compact: true })}
                  sub="Owed to coaches"
                  definition="sum(coaching_transactions.net_cents) — gross minus the platform fee, frozen per-transaction at charge time. Actual escrow/transfer state is shown separately below."
                />
                <Kpi
                  label="FitFo platform take"
                  value={fmtMoney(data.coaching_platform_fee_cents, { cents: true, compact: true })}
                  sub={`${fmtPct(data.coaching_take_rate_pct)} effective take rate`}
                  definition="sum(coaching_transactions.platform_fee_cents) ÷ GMV. Take rate is per-coach negotiated (platform_fee_bps), frozen per transaction, so this is a blended average across all coaches."
                />
                <Kpi
                  label="Refunded (in GMV window)"
                  value={fmtMoney(data.coaching_refunded_in_gmv_cents, { cents: true, compact: true })}
                  higherIsBetter={false}
                  definition="sum(coaching_transactions.refunded_cents) for transactions charged in this window, already netted out of the GMV figure above."
                />
              </TileGrid>
              {data.coaching_gmv_by_provider.length > 0 ? (
                <div className="mt-3">
                  <RankedBars
                    rows={data.coaching_gmv_by_provider.map((r) => ({
                      label: providerLabel(r.provider),
                      value: r.gmv_cents ?? 0,
                      sub: r.txn_count !== undefined ? `${fmtNum(r.txn_count)} txns` : undefined,
                    }))}
                    valueFormat={(v) => fmtMoney(v, { cents: true, compact: true })}
                    emptyLabel="No coaching GMV by provider yet."
                  />
                </div>
              ) : null}
            </div>

            {/* ---- Trial -> paid funnel ---- */}
            <div>
              <SubHead
                title="Trial → paid conversion"
                hint="App subscriptions (RevenueCat)"
                right={
                  <Badge tone={data.trial_conversion_rate_pct !== null && data.trial_conversion_rate_pct >= 30 ? "good" : "neutral"}>
                    {fmtPct(data.trial_conversion_rate_pct)} conversion
                  </Badge>
                }
              />
              <Funnel
                unit="trials"
                steps={[
                  { label: "Trials started", value: data.trials_started },
                  { label: "Reached trial end", value: data.trials_reached_end },
                  {
                    label: "Converted to paid",
                    value: data.trials_converted,
                    note:
                      data.median_days_to_convert !== null
                        ? `Median ${fmtDuration(data.median_days_to_convert * 86400)} to convert`
                        : undefined,
                  },
                ]}
              />
              <TileGrid cols={3}>
                <Kpi
                  label="Conversion rate"
                  value={fmtPct(data.trial_conversion_rate_pct)}
                  deltaPct={delta(data.trial_conversion_rate_pct, data.prior_trial_conversion_rate_pct)}
                  definition="subscription_state: trials_converted ÷ trials_started, where trial_start_at falls in this window and 'converted' = current_period_start_at at or after trial_end_at (a real paid period began)."
                />
                <Kpi
                  label="Still in trial"
                  value={fmtNum(data.trials_still_active)}
                  definition="subscription_state rows with trial_start_at in this window and status = 'trialing' right now."
                />
                <Kpi
                  label="Expired without converting"
                  value={fmtNum(data.trials_expired_no_convert)}
                  higherIsBetter={false}
                  definition="subscription_state rows with trial_start_at in this window, status = 'expired', and no paid period ever started."
                />
              </TileGrid>
            </div>

            {/* ---- Plan / price-point performance ---- */}
            <div>
              <SubHead title="Plan & price-point performance" hint="Coaching offers + RevenueCat products" />
              <DataTable
                columns={planColumns}
                rows={data.plan_rows}
                rowKey={(row, i) => `${row.source}-${row.id}-${i}`}
                initialSort={{ key: "mrr", dir: "desc" }}
                emptyLabel="No active plans found."
              />
            </div>

            {/* ---- ARPU / ARPPU / LTV ---- */}
            <div>
              <SubHead title="ARPU, ARPPU & LTV" />
              <TileGrid cols={4}>
                <Kpi
                  label="ARPU"
                  value={data.arpu_cents === null ? "—" : fmtMoney(data.arpu_cents, { cents: true })}
                  sub={`Per MAU (${fmtNum(data.mau)})`}
                  definition="Total MRR ÷ MAU. MAU prefers RevenueCat customers_active (monthly resolution); falls back to community_growth_metrics / user_daily_activity when RC is unavailable."
                />
                <Kpi
                  label="ARPPU"
                  value={data.arppu_cents === null ? "—" : fmtMoney(data.arppu_cents, { cents: true })}
                  sub={`Per paying user (${fmtNum(data.paying_users_total)})`}
                  definition="Total MRR ÷ (RevenueCat active_subscriptions + distinct coaching_entitlements.email with access_active=true). A user paying for both app and coaching is counted twice — no cross-system identity join exists to dedupe."
                />
                <Kpi
                  label="LTV (stated assumption)"
                  value={data.ltv_cents === null ? "—" : fmtMoney(data.ltv_cents, { cents: true })}
                  sub={`Assumes ARPU ÷ ${fmtPct(data.monthly_churn_rate_pct)} monthly churn`}
                  definition="LTV = ARPU ÷ monthly churn rate. Churn rate is the coaching-MRR churn rate above (see that card's definition) used as a blended proxy — RevenueCat exposes no MRR-movement history to derive an app-specific rate. Flat-retention assumption, no discounting."
                />
                <Kpi
                  label="Paying users"
                  value={fmtNum(data.paying_users_total)}
                  sub={`${fmtNum(data.paying_users_coaching)} coaching · ${fmtNum(data.app_active_subscriptions)} app`}
                  definition="Distinct coaching_entitlements.email with access_active=true, plus RevenueCat active_subscriptions."
                />
              </TileGrid>
            </div>

            {/* ---- Refunds ---- */}
            <div>
              <SubHead title="Refunds" hint="Coaching marketplace — disputes are not tracked in any table" />
              <TileGrid cols={3}>
                <Kpi
                  label="Refunds"
                  value={fmtNum(data.refund_count)}
                  deltaPct={delta(data.refund_count, data.prior_refund_count)}
                  higherIsBetter={false}
                  definition="count(coaching_transactions) where refunded_cents > 0, charged in this window."
                />
                <Kpi
                  label="Refunded amount"
                  value={fmtMoney(data.refund_amount_cents, { cents: true, compact: true })}
                  deltaPct={delta(data.refund_amount_cents, data.prior_refund_amount_cents)}
                  higherIsBetter={false}
                  definition="sum(coaching_transactions.refunded_cents) for transactions charged in this window."
                />
                <Kpi
                  label="Refund rate (off gross)"
                  value={fmtPct(data.refund_rate_pct)}
                  deltaPct={delta(data.refund_rate_pct, data.prior_refund_rate_pct)}
                  higherIsBetter={false}
                  definition="Refunded amount ÷ (GMV + refunded amount), i.e. refunded ÷ gross-before-refund. Disputes have no dedicated table in this schema and are not counted here."
                />
              </TileGrid>
            </div>

            {/* ---- Payment failures & recovery ---- */}
            <div>
              <SubHead title="Payment failures" hint="Coaching Stripe subscriptions" />
              <TileGrid cols={3}>
                <Kpi
                  label="Past-due subscriptions"
                  value={fmtNum(data.failed_payments_count)}
                  higherIsBetter={false}
                  definition={`admin_business.list_failed_payments(): live Stripe past_due/unpaid subscriptions merged with the coaching_entitlements webhook mirror, deduped by email. Source: ${
                    data.failed_payments_source ?? "unknown"
                  }.`}
                />
                <Kpi
                  label="Past-due value"
                  value={
                    data.failed_payments_value_cents === null
                      ? "—"
                      : fmtMoney(data.failed_payments_value_cents, { cents: true, compact: true })
                  }
                  higherIsBetter={false}
                  definition="Best-effort sum of each past-due subscription's open-invoice amount, parsed from the Stripe hosted-invoice display label (USD rows only). Not available when Stripe doesn't return an open invoice for a row."
                />
                <Kpi
                  label="Recovery rate"
                  value="—"
                  definition="Not available: recovering from past-due requires a payment-failure history log (when a subscription entered and exited past_due), which does not exist in this schema — only the current past-due snapshot above is tracked."
                />
              </TileGrid>
            </div>

            {/* ---- Promo / discount load ---- */}
            <div>
              <SubHead title="Promo, discount & free-grant load" />
              <TileGrid cols={3}>
                <Kpi
                  label="Discount redemptions"
                  value={fmtNum(data.discount_redemptions_count)}
                  sub={`${fmtNum(data.active_discount_codes)} active codes`}
                  higherIsBetter={false}
                  definition="count(coaching_promo_redemptions) joined to coaching_promo_codes where kind='discount', redeemed in this window. Redemptions have no linked transaction/amount column, so a discounted-dollar-share of revenue cannot be computed from this schema — redemption counts are the closest available signal."
                />
                <Kpi
                  label="Free-grant redemptions"
                  value={fmtNum(data.free_grant_redemptions_count)}
                  sub="Coaching promo codes, kind=free_grant"
                  higherIsBetter={false}
                  definition="count(coaching_promo_redemptions) joined to coaching_promo_codes where kind='free_grant', redeemed in this window. Dilutes reported paid conversion — kept separate from paid-plan metrics throughout this section."
                />
                <Kpi
                  label="Manual + code-based free grants"
                  value={fmtNum(
                    data.manual_free_grants_count + data.pro_trial_codes_redeemed + data.pro_pass_codes_redeemed,
                  )}
                  sub={`${fmtNum(data.manual_free_grants_count)} coaching · ${fmtNum(
                    data.pro_trial_codes_redeemed + data.pro_pass_codes_redeemed,
                  )} app (all-time)`}
                  higherIsBetter={false}
                  definition="coaching_manual_tier_grants granted in this window, plus admin_managed_codes (pro_trial + pro_pass) redemption_count. The admin_managed_codes counter is cumulative all-time — it has no per-redemption timestamp log, so it cannot be windowed."
                />
              </TileGrid>
            </div>

            {/* ---- Escrow position ---- */}
            <div>
              <SubHead title="Escrow position" hint="Coaching payout ledger" />
              <TileGrid cols={4}>
                <Kpi
                  label="Held in escrow"
                  value={fmtMoney(data.escrow_held_cents, { cents: true, compact: true })}
                  sub="8-day window, not yet due"
                  definition="sum(coaching_payment_allocations.amount_cents) where escrow_status='held'."
                />
                <Kpi
                  label="Pre-escrow hold"
                  value={fmtMoney(data.escrow_on_hold_cents, { cents: true, compact: true })}
                  sub="Awaiting admin approval"
                  definition="sum(coaching_payment_allocations.amount_cents) where escrow_status='on_hold' — payments FitFo holds pending admin approval (e.g. coach not yet banked)."
                />
                <Kpi
                  label="Released (all-time)"
                  value={fmtMoney(data.escrow_released_cents, { cents: true, compact: true })}
                  sub={`${fmtMoney(data.escrow_released_in_window_cents, { cents: true, compact: true })} this window`}
                  definition="sum(coaching_payment_allocations.amount_cents) where escrow_status='released' (Stripe Transfer completed). 'This window' filters on released_at."
                />
                <Kpi
                  label="Failed transfers"
                  value={fmtMoney(data.escrow_failed_cents, { cents: true, compact: true })}
                  higherIsBetter={false}
                  definition="sum(coaching_payment_allocations.amount_cents) where escrow_status='failed' — transfer kept erroring and needs manual review."
                />
              </TileGrid>
            </div>
          </>
        ) : (
          <Unavailable label="No monetization data yet." />
        )}
      </SectionBody>
    </BoardSection>
  );
}
