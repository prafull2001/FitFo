"use client";

import { useBoardSection } from "@/components/admin/board/useBoardSection";
import {
  Badge,
  BarSeries,
  Callout,
  Funnel,
  Kpi,
  RankedBars,
  SectionBody,
  SubHead,
  TileGrid,
  BoardSection,
  delta,
  fmtDuration,
  fmtNum,
  fmtPct,
  share,
  type SeriesPoint,
} from "@/components/admin/board/primitives";

/**
 * Growth & acquisition payload from GET /api/admin/board/growth.
 *
 * Mirrors `app.services.board_growth.get_growth_board` exactly. See
 * sql/214_board_growth.sql's header comment for the attribution caveats
 * baked into signup_method_mix / acquisition_mix / the referral loop
 * numbers — this component renders them as-is, it doesn't reinterpret them.
 */
interface LabelValue {
  label: string;
  value: number;
}

interface GrowthBoardPayload {
  section?: string;
  days: number;
  generated_at?: string;
  available: boolean;
  degraded?: boolean;
  degraded_reason?: string;
  unavailable_reason?: string;
  source?: string;

  signups_total: number;
  prior_signups_total: number;
  signups_daily: LabelValue[];
  signups_weekly: LabelValue[];

  funnel: LabelValue[];
  bottlenecks: string[];

  onboarded_rate_pct: number | null;
  prior_onboarded_rate_pct: number | null;
  activated_rate_pct: number | null;
  prior_activated_rate_pct: number | null;

  median_hours_to_first_workout: number | null;
  prior_median_hours_to_first_workout: number | null;
  p90_hours_to_first_workout: number | null;
  never_worked_out_share_pct: number | null;

  signup_method_mix: LabelValue[];
  acquisition_mix: LabelValue[];
  unattributed_users: number;

  referred_signups_window: number;
  referring_users_window: number;
  k_factor: number | null;
  prior_k_factor: number | null;
  referral_share_pct: number | null;
  prior_referral_share_pct: number | null;

  platform_mix: LabelValue[];

  wow_growth_pct: number | null;
  compounding_weekly_growth_pct: number | null;
}

function toSeries(rows: LabelValue[] | undefined): SeriesPoint[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({ label: r.label, value: Number(r.value) || 0 }));
}

function hoursValue(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "—";
  return fmtDuration(hours * 3600);
}

const ACQUISITION_TONE: Record<string, "neutral" | "good" | "warn" | "bad"> = {
  Referral: "good",
  "Community invite": "good",
  "Coach presale lead": "neutral",
  "Creator pass": "neutral",
  "Creator code": "neutral",
  Unattributed: "warn",
};

export function GrowthSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<GrowthBoardPayload>("growth", { days });

  const daily = toSeries(data?.signups_daily);
  const weekly = toSeries(data?.signups_weekly);
  const funnelSteps = Array.isArray(data?.funnel)
    ? data!.funnel.map((s) => ({ label: s.label, value: Number(s.value) || 0 }))
    : [];
  const methodRows = Array.isArray(data?.signup_method_mix)
    ? data!.signup_method_mix.map((r) => ({ label: r.label, value: Number(r.value) || 0 }))
    : [];
  const acquisitionRows = Array.isArray(data?.acquisition_mix)
    ? data!.acquisition_mix.map((r) => ({
        label: r.label,
        value: Number(r.value) || 0,
        tone: ACQUISITION_TONE[r.label] ?? "neutral",
      }))
    : [];
  const platformRows = Array.isArray(data?.platform_mix)
    ? data!.platform_mix.map((r) => ({ label: r.label, value: Number(r.value) || 0 }))
    : [];

  return (
    <BoardSection
      id="board-growth"
      title="Growth & acquisition"
      description="Where users come from, and whether they ever start using the product: signup volume, the activation funnel from signup to a second workout, acquisition-surface attribution, and referral-loop health."
      actions={data?.degraded ? <Badge tone="warn">Degraded — see note below</Badge> : null}
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="Growth metrics aren't available yet."
        unavailableHint={data?.unavailable_reason}
      >
        {data ? (
          <>
            {data.degraded ? (
              <Callout tone="warn" title="Running in degraded mode">
                {data.degraded_reason ??
                  "board_growth_metrics migration hasn't been applied yet; only the signups headline is real."}
              </Callout>
            ) : null}

            <div>
              <SubHead title="Headline" hint={`Trailing ${data.days} days`} />
              <TileGrid cols={3}>
                <Kpi
                  label="New signups"
                  value={fmtNum(data.signups_total)}
                  deltaPct={delta(data.signups_total, data.prior_signups_total)}
                  definition="Count of profiles rows created in the trailing window (a profile row is only ever created once phone/email/Apple/Google/username+password identity is proven, so this is real signups, not form starts)."
                  spark={daily.map((p) => p.value)}
                />
                <Kpi
                  label="Activation rate"
                  value={fmtPct(data.activated_rate_pct)}
                  deltaPct={delta(data.activated_rate_pct, data.prior_activated_rate_pct)}
                  definition="Share of window signups with at least one completed_workouts row as of today. Recent signups haven't had much time to activate yet, so this number is naturally lower for a short trailing window."
                />
                <Kpi
                  label="Onboarding completion"
                  value={fmtPct(data.onboarded_rate_pct)}
                  deltaPct={delta(data.onboarded_rate_pct, data.prior_onboarded_rate_pct)}
                  definition="Share of window signups with a profile_onboarding row (goals, split, experience level, etc. saved)."
                />
                <Kpi
                  label="Time to first workout (median)"
                  value={hoursValue(data.median_hours_to_first_workout)}
                  deltaPct={delta(
                    data.median_hours_to_first_workout,
                    data.prior_median_hours_to_first_workout,
                  )}
                  higherIsBetter={false}
                  sub={`p90: ${hoursValue(data.p90_hours_to_first_workout)}`}
                  definition="Median hours from profiles.created_at to the first completed_workouts row, among window signups who have logged one. Lower is better."
                />
                <Kpi
                  label="Never activated"
                  value={fmtPct(data.never_worked_out_share_pct)}
                  higherIsBetter={false}
                  definition="Share of window signups with zero completed_workouts rows as of today. Recent cohorts are time-censored — they simply haven't had the days to activate yet — so read this alongside the window length."
                />
                <Kpi
                  label="Week-over-week growth"
                  value={fmtPct(data.wow_growth_pct)}
                  definition="Signups in the last 7 days vs. the 7 days before that."
                  sub={
                    data.compounding_weekly_growth_pct !== null
                      ? `Compounding weekly rate across window: ${fmtPct(data.compounding_weekly_growth_pct)}`
                      : undefined
                  }
                />
              </TileGrid>
            </div>

            {data.bottlenecks.length ? (
              <div className="space-y-2">
                <SubHead title="Bottlenecks" />
                {data.bottlenecks.map((line, i) => (
                  <Callout key={i} tone="warn" title={line} />
                ))}
              </div>
            ) : null}

            <div>
              <SubHead title="Signups over time" hint="Daily, trailing window" />
              <BarSeries points={daily} />
              {weekly.length > 1 ? (
                <div className="mt-4">
                  <p className="mb-2 text-xs text-text-muted">Weekly</p>
                  <BarSeries points={weekly} />
                </div>
              ) : null}
            </div>

            <div>
              <SubHead
                title="Activation funnel"
                hint="Signed up → verified → username → onboarded → 1st workout → 2nd workout → week-2 workout"
              />
              <Funnel steps={funnelSteps} unit="users" />
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
              <div>
                <SubHead title="Signup method mix" hint="Best-effort — see definition" />
                <RankedBars
                  rows={methodRows}
                  emptyLabel="No signups in this window."
                />
              </div>
              <div>
                <SubHead title="Acquisition surface mix" hint="Unattributed ≠ organic" />
                <RankedBars
                  rows={acquisitionRows}
                  emptyLabel="No signups in this window."
                />
                <p className="mt-2 text-xs text-text-muted">
                  {fmtNum(data.unattributed_users)} of {fmtNum(data.signups_total)} signups (
                  {share(data.unattributed_users, data.signups_total)}) have no attribution
                  signal in this schema — no referral, invite, presale redemption, or creator
                  code. They are labeled Unattributed rather than assumed organic.
                </p>
              </div>
            </div>

            <div>
              <SubHead title="Referral loop health" hint="FitFo Pro referral program only" />
              <TileGrid cols={4}>
                <Kpi
                  label="Referred signups"
                  value={fmtNum(data.referred_signups_window)}
                  definition="Rows in referrals with created_at in the trailing window — accepted, attributed referred signups. There is no durable 'invite sent' event in this schema, so an accept rate cannot be computed separately from K-factor."
                />
                <Kpi
                  label="Referring users"
                  value={fmtNum(data.referring_users_window)}
                  definition="Distinct referrers with at least one accepted referral in the trailing window."
                />
                <Kpi
                  label="K-factor"
                  value={data.k_factor === null ? "—" : data.k_factor.toFixed(2)}
                  deltaPct={delta(data.k_factor, data.prior_k_factor)}
                  target="1.0"
                  definition="Referred signups ÷ referring users in the window. Because invites-sent isn't tracked, this already has acceptance baked in — it directly answers 'how many new users does each existing referring user bring,' the same number K-factor is meant to capture."
                />
                <Kpi
                  label="Share of new users via referral"
                  value={fmtPct(data.referral_share_pct)}
                  deltaPct={delta(data.referral_share_pct, data.prior_referral_share_pct)}
                  definition="Referred signups ÷ total signups in the window."
                />
              </TileGrid>
            </div>

            <div>
              <SubHead title="Platform mix (new users)" hint="Latest snapshot from user_app_activity" />
              <RankedBars
                rows={platformRows}
                emptyLabel="No new users have made an authenticated app request yet."
              />
            </div>
          </>
        ) : null}
      </SectionBody>
    </BoardSection>
  );
}
