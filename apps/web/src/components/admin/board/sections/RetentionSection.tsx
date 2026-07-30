"use client";
import { formatBoardWindowPhrase, isBoardAllTime } from "@/components/admin/board/boardWindow";

/**
 * Retention & cohorts — the most investor-scrutinised card on the board.
 *
 * Two activity signals appear here and they are never blended:
 *  - completed_workouts (a real logged workout) is the PRIMARY signal for
 *    every cohort grid, curve, and classic Dx rate below. It has existed
 *    since launch, so these numbers are honest on day one.
 *  - user_daily_activity (app opens) only has history from whenever
 *    migration 212 was deployed to this environment. It powers exactly one
 *    block at the bottom — App-open retention — labelled with the date its
 *    history begins.
 *
 * All aggregation happens in board_retention_metrics (sql/215_board_retention.sql);
 * this component only renders what the RPC already computed.
 */

import { useMemo } from "react";
import { useBoardSection } from "@/components/admin/board/useBoardSection";
import {
  BoardSection,
  SubHead,
  TileGrid,
  Kpi,
  BarSeries,
  RankedBars,
  CohortHeatmap,
  Unavailable,
  Badge,
  Callout,
  SectionBody,
  fmtNum,
  fmtPct,
  delta,
  type SeriesPoint,
} from "@/components/admin/board/primitives";

/* ────────────────────────────── payload types ────────────────────────────── */

interface CohortRow {
  cohort_label: string;
  cohort_start: string;
  cohort_size: number;
  values: Array<number | null>;
}

interface ClassicRetentionPoint {
  current_pct: number | null;
  current_cohort_size: number;
  prior_pct: number | null;
  prior_cohort_size: number;
}

type ClassicRetention = Partial<Record<"d1" | "d7" | "d14" | "d30" | "d60" | "d90", ClassicRetentionPoint>>;

interface FirstWeekBucket {
  workouts_bucket: "0" | "1" | "2" | "3+";
  cohort_size: number;
  w4_retention_pct: number | null;
}

interface RollingPoint {
  week: number;
  pct: number | null;
  cohort_size: number;
}

interface Resurrection {
  dormant_users: number;
  resurrected_users: number;
  resurrection_rate_pct: number | null;
}

interface StreakBucket {
  bucket: string;
  count: number;
}

interface StreakSurvival {
  users_with_streak: number;
  survival_7d_pct: number | null;
  survival_14d_pct: number | null;
  survival_30d_pct: number | null;
}

interface FreezeStats {
  earned_total: number;
  consumed_total: number;
  consumed_in_window: number;
  consumption_rate_pct: number | null;
}

interface PowerBand {
  band: string;
  users: number;
  share_pct: number | null;
}

interface AppOpenRetentionPoint {
  pct: number | null;
  cohort_size: number;
}

type AppOpenRetention = Partial<Record<"d1" | "d7" | "d30", AppOpenRetentionPoint>>;

interface RetentionPayload {
  available: boolean;
  days: number;
  total_users: number;
  mau_total: number;
  app_open_history_start: string | null;
  weekly_cohorts: CohortRow[];
  monthly_cohorts: CohortRow[];
  classic_retention: ClassicRetention;
  first_week_behavior: FirstWeekBucket[];
  rolling_retention_curve: RollingPoint[];
  resurrection: Resurrection;
  streak_distribution: StreakBucket[];
  streak_survival: StreakSurvival;
  freeze_stats: FreezeStats;
  power_user_bands: PowerBand[];
  app_open_retention: AppOpenRetention;
  unavailable_reason?: string;
}

/* ──────────────────────────────── helpers ────────────────────────────────── */

const CLASSIC_DEFS: Array<{ key: keyof ClassicRetention; label: string; days: number }> = [
  { key: "d1", label: "D1 retention", days: 1 },
  { key: "d7", label: "D7 retention", days: 7 },
  { key: "d14", label: "D14 retention", days: 14 },
  { key: "d30", label: "D30 retention", days: 30 },
  { key: "d60", label: "D60 retention", days: 60 },
  { key: "d90", label: "D90 retention", days: 90 },
];

const FIRST_WEEK_LABEL: Record<FirstWeekBucket["workouts_bucket"], string> = {
  "0": "0 workouts in week 1",
  "1": "1 workout in week 1",
  "2": "2 workouts in week 1",
  "3+": "3+ workouts in week 1",
};

function toHeatmapRows(rows: CohortRow[]): Array<{ label: string; size: number; values: Array<number | null> }> {
  return rows.map((r) => ({ label: r.cohort_label, size: r.cohort_size, values: r.values }));
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/* ─────────────────────────────────────────────────────────────────────────── */

export function RetentionSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<RetentionPayload>("retention", { days });

  const rollingPoints: SeriesPoint[] = useMemo(() => {
    if (!data?.rolling_retention_curve) return [];
    return data.rolling_retention_curve
      .filter((p) => p.cohort_size > 0)
      .map((p) => ({ label: `W${p.week}`, value: p.pct ?? 0 }));
  }, [data?.rolling_retention_curve]);

  const firstWeekRows = useMemo(() => {
    if (!data?.first_week_behavior) return [];
    return data.first_week_behavior
      .filter((b) => b.cohort_size > 0)
      .map((b) => ({
        label: FIRST_WEEK_LABEL[b.workouts_bucket],
        value: b.w4_retention_pct ?? 0,
        sub: `${fmtNum(b.cohort_size, { compact: true })} users`,
      }));
  }, [data?.first_week_behavior]);

  const streakRows = useMemo(() => {
    if (!data?.streak_distribution) return [];
    return data.streak_distribution
      .filter((b) => b.count > 0)
      .map((b) => ({ label: `${b.bucket} days`, value: b.count }));
  }, [data?.streak_distribution]);

  const powerRows = useMemo(() => {
    if (!data?.power_user_bands) return [];
    return data.power_user_bands
      .filter((b) => b.users > 0)
      .map((b) => ({
        label: b.band === "0" ? "0 (dormant this week)" : `${b.band} workouts/week`,
        value: b.share_pct ?? 0,
        sub: `${fmtNum(b.users, { compact: true })} users`,
      }));
  }, [data?.power_user_bands]);

  return (
    <BoardSection
      id="board-retention"
      title="Retention & cohorts"
      description={`Who is still here weeks after they signed up. ${isBoardAllTime(days) ? "All-time" : `Trailing ${days} days`} for the cohort window, resurrection, and streak-freeze totals.`}
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="Retention metrics aren't available yet."
        unavailableHint={
          data?.unavailable_reason ?? "Run sql/215_board_retention.sql (board_retention_metrics) in Supabase."
        }
      >
        {data ? (
          <>
            <Callout tone="neutral" title="Two activity signals — never blended">
              Every cohort grid and Dx rate below is built on <Badge>completed_workouts</Badge> — a real logged
              workout, excluding rest days and streak-freeze fill-ins, available since launch. The separate{" "}
              <Badge>App-open retention</Badge> block at the bottom uses day-bucketed app opens
              (user_daily_activity), whose history only begins{" "}
              {data.app_open_history_start ? formatDate(data.app_open_history_start) : "once that table has rows"}.
              The two are reported side by side, never combined into one number.
            </Callout>

            {/* ── classic Dx retention ───────────────────────────────────── */}
            <div>
              <SubHead
                title="Classic retention"
                hint="Share of a signup cohort with ≥1 real workout exactly N days after signup"
              />
              <TileGrid cols={6}>
                {CLASSIC_DEFS.map(({ key, label, days: dx }) => {
                  const point = data.classic_retention[key];
                  return (
                    <Kpi
                      key={key}
                      label={label}
                      value={fmtPct(point?.current_pct ?? null)}
                      deltaPct={delta(point?.current_pct ?? null, point?.prior_pct ?? null)}
                      sub={`${fmtNum(point?.current_cohort_size ?? 0, { compact: true })} users in cohort`}
                      definition={`Share of the signup cohort (completed_workouts, real workouts only) that logged a workout exactly ${dx} day${dx === 1 ? "" : "s"} after signup. Delta compares the current cohort window (${formatBoardWindowPhrase(days)}) to the equal-length window before it.`}
                    />
                  );
                })}
              </TileGrid>
            </div>

            {/* ── weekly cohort heatmap ──────────────────────────────────── */}
            <div>
              <SubHead
                title="Weekly signup-cohort retention"
                hint="Rows = weekly signup cohorts (newest first) · completed_workouts"
              />
              <CohortHeatmap
                rows={toHeatmapRows(data.weekly_cohorts)}
                periodLabel="W"
                emptyLabel="No weekly cohorts in this window yet."
              />
            </div>

            {/* ── monthly cohort heatmap ─────────────────────────────────── */}
            <div>
              <SubHead
                title="Monthly signup-cohort retention"
                hint="Rows = monthly signup cohorts (newest first) · completed_workouts"
              />
              <CohortHeatmap
                rows={toHeatmapRows(data.monthly_cohorts)}
                periodLabel="M"
                emptyLabel="No monthly cohorts in this window yet."
              />
            </div>

            {/* ── first-week behaviour / aha moment ──────────────────────── */}
            <div>
              <SubHead
                title="Retention by first-week behaviour"
                hint="W4 retention split by workouts logged in week 1 — the aha-moment analysis"
              />
              {firstWeekRows.length ? (
                <RankedBars
                  rows={firstWeekRows}
                  valueFormat={(v) => fmtPct(v)}
                  emptyLabel="No cohorts old enough to reach W4 yet."
                />
              ) : (
                <Unavailable label="No cohorts old enough to reach W4 (35+ days since signup) yet." />
              )}
            </div>

            {/* ── rolling retention curve ─────────────────────────────────── */}
            <div>
              <SubHead
                title="Rolling retention curve"
                hint="Share of all users still active N weeks after their own signup date · completed_workouts"
              />
              <BarSeries points={rollingPoints} valueFormat={(v) => fmtPct(v)} />
            </div>

            {/* ── resurrection ───────────────────────────────────────────── */}
            <div>
              <SubHead
                title="Resurrection"
                hint={
                  isBoardAllTime(days)
                    ? "Dormant ≥28 days as of the start of the all-time window"
                    : `Dormant ≥28 days as of the start of the trailing ${days}-day window`
                }
              />
              <TileGrid cols={3}>
                <Kpi
                  label="Dormant users"
                  value={fmtNum(data.resurrection.dormant_users, { compact: true })}
                  definition={
                    isBoardAllTime(days)
                      ? "Users whose last real workout was ≥28 days before the start of the all-time window."
                      : `Users whose last real workout was ≥28 days before the start of the trailing ${days}-day window.`
                  }
                />
                <Kpi
                  label="Resurrected"
                  value={fmtNum(data.resurrection.resurrected_users, { compact: true })}
                  definition="Dormant users who logged ≥1 real workout inside the window."
                />
                <Kpi
                  label="Resurrection rate"
                  value={fmtPct(data.resurrection.resurrection_rate_pct)}
                  definition="Resurrected users ÷ dormant users, both from completed_workouts."
                />
              </TileGrid>
            </div>

            {/* ── streak survival ────────────────────────────────────────── */}
            <div>
              <SubHead
                title="Streak survival"
                hint="Tag-agnostic: rest days and spent streak freezes keep a streak alive, same as the streak leaderboard"
              />
              <TileGrid cols={4}>
                <Kpi
                  label="Users with a streak"
                  value={fmtNum(data.streak_survival.users_with_streak, { compact: true })}
                  definition="Users whose longest streak ever reached at least 1 day."
                />
                <Kpi
                  label="Survived past 7d"
                  value={fmtPct(data.streak_survival.survival_7d_pct)}
                  definition="Of users with a streak, the share whose longest streak reached ≥7 days."
                />
                <Kpi
                  label="Survived past 14d"
                  value={fmtPct(data.streak_survival.survival_14d_pct)}
                  definition="Of users with a streak, the share whose longest streak reached ≥14 days."
                />
                <Kpi
                  label="Survived past 30d"
                  value={fmtPct(data.streak_survival.survival_30d_pct)}
                  definition="Of users with a streak, the share whose longest streak reached ≥30 days."
                />
              </TileGrid>
              <div className="mt-3">
                {streakRows.length ? (
                  <RankedBars rows={streakRows} valueFormat={(v) => fmtNum(v, { compact: true })} tone="neutral" />
                ) : (
                  <Unavailable label="No streaks recorded yet." />
                )}
              </div>
              <div className="mt-3">
                <TileGrid cols={3}>
                  <Kpi
                    label="Freezes earned (lifetime)"
                    value={fmtNum(data.freeze_stats.earned_total, { compact: true })}
                    definition="Total streak freezes ever granted (streak milestone, admin grant, or signup bonus)."
                  />
                  <Kpi
                    label="Freezes consumed in window"
                    value={fmtNum(data.freeze_stats.consumed_in_window, { compact: true })}
                    definition={`Streak freezes spent to cover a missed day in the ${formatBoardWindowPhrase(days)}.`}
                  />
                  <Kpi
                    label="Freeze consumption rate"
                    value={fmtPct(data.freeze_stats.consumption_rate_pct)}
                    definition="Lifetime freezes consumed ÷ lifetime freezes earned — how often an earned freeze actually gets spent to save a streak."
                  />
                </TileGrid>
              </div>
            </div>

            {/* ── power users ─────────────────────────────────────────────── */}
            <div>
              <SubHead
                title="Power-user band"
                hint={`Workouts logged in the trailing 7 days per MAU user (${fmtNum(data.mau_total, {
                  compact: true,
                })} MAU, trailing 30 days)`}
              />
              {powerRows.length ? (
                <RankedBars rows={powerRows} valueFormat={(v) => fmtPct(v)} />
              ) : (
                <Unavailable label="No MAU activity recorded yet." />
              )}
            </div>

            {/* ── app-open retention (secondary signal) ───────────────────── */}
            <div>
              <SubHead
                title="App-open retention (secondary signal)"
                right={<Badge tone={data.app_open_history_start ? "neutral" : "warn"}>user_daily_activity</Badge>}
              />
              {data.app_open_history_start ? (
                <>
                  <p className="mb-3 text-xs text-text-muted">
                    Based on day-bucketed app opens; history begins {formatDate(data.app_open_history_start)}. Only
                    cohorts that signed up on or after that date are counted below — this is a different signal from
                    the completed-workouts numbers above and is intentionally not combined with them.
                  </p>
                  <TileGrid cols={3}>
                    {(["d1", "d7", "d30"] as const).map((key) => {
                      const point = data.app_open_retention[key];
                      return (
                        <Kpi
                          key={key}
                          label={`${key.toUpperCase()} app-open retention`}
                          value={fmtPct(point?.pct ?? null)}
                          sub={`${fmtNum(point?.cohort_size ?? 0, { compact: true })} users in cohort`}
                          definition={`Share of users (who signed up on/after ${formatDate(
                            data.app_open_history_start,
                          )}) with an app-open logged exactly ${key.slice(1)} days after signup.`}
                        />
                      );
                    })}
                  </TileGrid>
                </>
              ) : (
                <Unavailable
                  label="No app-open history yet."
                  hint="user_daily_activity (migration 212) has no rows on this environment yet — this signal will populate once it does."
                />
              )}
            </div>
          </>
        ) : null}
      </SectionBody>
    </BoardSection>
  );
}
