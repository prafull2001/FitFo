"use client";

import {
  BoardSection,
  SubHead,
  TileGrid,
  Kpi,
  BarSeries,
  RankedBars,
  Unavailable,
  Badge,
  Callout,
  SectionBody,
  fmtNum,
  fmtDuration,
  fmtPct,
  delta,
} from "@/components/admin/board/primitives";
import { formatBoardWindowBadge } from "@/components/admin/board/boardWindow";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ─────────────────────────────── payload shape ────────────────────────── */

interface LabeledValue {
  label: string;
  value: number | null;
}

interface EngagementHeadline {
  workouts_total: number;
  prior_workouts_total: number;
  active_loggers: number;
  prior_active_loggers: number;
  workouts_per_active_user_week: number | null;
  prior_workouts_per_active_user_week: number | null;
  median_duration_seconds: number | null;
  prior_median_duration_seconds: number | null;
  p90_duration_seconds: number | null;
  median_sets_per_workout: number | null;
  p90_sets_per_workout: number | null;
  median_exercises_per_workout: number | null;
  median_rest_seconds: number | null;
  total_sets_logged: number;
  prior_total_sets_logged: number;
  total_volume_lbs: number | null;
  prior_total_volume_lbs: number | null;
  live_active_sessions: number;
}

interface EngagementScheduled {
  created: number;
  completed: number;
  completion_pct: number | null;
}

interface EngagementStreaks {
  streak_eligible_users: number;
  users_with_active_streak: number;
  active_streak_share_pct: number | null;
  longest_streak_days_max: number;
  current_streak_distribution: LabeledValue[];
  freezes_earned_in_window: number;
  freezes_consumed_in_window: number;
  freeze_balance_outstanding: number;
  rest_days_logged_in_window: number;
}

interface EngagementCardio {
  sessions_total: number;
  prior_sessions_total: number;
  gps_sessions: number;
  quicklog_sessions: number;
  total_distance_mi: number | null;
  total_duration_min: number;
}

interface EngagementTracking {
  body_weight_users: number;
  body_weight_adoption_pct: number | null;
  waist_users: number;
  waist_adoption_pct: number | null;
  checkin_users: number;
  checkin_adoption_pct: number | null;
  retention_trackers_pct: number | null;
  retention_non_trackers_pct: number | null;
}

interface EngagementCatalogue {
  top_exercises: LabeledValue[];
  unmatched_queries_seen_in_window: number;
  top_unmatched: LabeledValue[];
  new_exercise_suggestions: number;
}

interface EngagementPrs {
  prs_in_window: number;
  prior_prs_in_window: number;
}

interface EngagementBoardPayload {
  available?: boolean;
  degraded?: boolean;
  degraded_reason?: string | null;
  days?: number;
  headline: EngagementHeadline;
  daily_volume_series: LabeledValue[];
  workouts_per_user_distribution: LabeledValue[];
  sourcing_mix: LabeledValue[];
  scheduled: EngagementScheduled;
  streaks: EngagementStreaks;
  cardio: EngagementCardio;
  tracking: EngagementTracking;
  catalogue: EngagementCatalogue;
  prs: EngagementPrs;
}

/* ────────────────────────────────── view ──────────────────────────────── */

export function EngagementSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<EngagementBoardPayload>(
    "engagement",
    { days },
  );

  const h = data?.headline;
  const spark = (data?.daily_volume_series ?? []).map((p) => p.value ?? 0);

  return (
    <BoardSection
      id="board-engagement"
      title="Engagement depth"
      description="How much real training actually happens — volume, session quality, completion, streaks, cardio, and the exercise-catalogue gaps it surfaces. Retention (do they come back) lives in its own section; this one is about depth of use once they're here."
      actions={
        data?.degraded ? (
          <Badge tone="warn">Degraded</Badge>
        ) : data?.available === false ? null : (
          <Badge tone="neutral">{formatBoardWindowBadge(data?.days ?? days)}</Badge>
        )
      }
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available !== false}
        onRetry={reload}
        unavailableLabel="Engagement metrics aren't available yet."
        unavailableHint="Run apps/api/sql/218_board_engagement.sql, then reload."
      >
        {data && data.available !== false ? (
          <>
            {data.degraded ? (
              <Callout tone="warn" title="Running on a fallback number">
                {data.degraded_reason ??
                  "The full metric set needs migration 218_board_engagement.sql. Showing a rough workout count in the meantime."}
              </Callout>
            ) : null}

            {/* ── Workout volume ─────────────────────────────────────── */}
            <div>
              <SubHead title="Workout volume" hint="Real workouts only — rest-day and streak-freeze backfill rows excluded." />
              <TileGrid cols={4}>
                <Kpi
                  label="Workouts logged"
                  value={fmtNum(h?.workouts_total)}
                  deltaPct={delta(h?.workouts_total, h?.prior_workouts_total)}
                  definition="Completed workout rows in the window, excluding rest-day check-ins and streak-freeze backfills."
                  spark={spark}
                />
                <Kpi
                  label="Active loggers"
                  value={fmtNum(h?.active_loggers)}
                  deltaPct={delta(h?.active_loggers, h?.prior_active_loggers)}
                  definition="Distinct users who logged at least one real workout in the window."
                />
                <Kpi
                  label="Workouts / active user / wk"
                  value={fmtNum(h?.workouts_per_active_user_week)}
                  deltaPct={delta(
                    h?.workouts_per_active_user_week,
                    h?.prior_workouts_per_active_user_week,
                  )}
                  definition="Workouts in window ÷ active loggers ÷ (window days ÷ 7). The core training-frequency number."
                />
                <Kpi
                  label="Live right now"
                  value={fmtNum(h?.live_active_sessions)}
                  definition="Users mid-workout with a heartbeat inside the last 20 minutes (active_workout_sessions). A live gauge, not a windowed figure — see the completion note below for why."
                />
              </TileGrid>
              <div className="mt-4 rounded-xl border border-border bg-surface p-4">
                <BarSeries
                  points={data.daily_volume_series.map((p) => ({ label: p.label, value: p.value ?? 0 }))}
                  valueFormat={(v) => fmtNum(v)}
                />
              </div>
              <div className="mt-4">
                <SubHead title="Workouts per user in window" />
                <RankedBars
                  rows={data.workouts_per_user_distribution.map((r) => ({
                    label: r.label,
                    value: r.value ?? 0,
                  }))}
                  emptyLabel="No workout activity in this window."
                />
              </div>
            </div>

            {/* ── Session quality ─────────────────────────────────────── */}
            <div>
              <SubHead title="Session quality" />
              <TileGrid cols={4}>
                <Kpi
                  label="Median duration"
                  value={fmtDuration(h?.median_duration_seconds)}
                  sub={`P90: ${fmtDuration(h?.p90_duration_seconds)}`}
                  deltaPct={delta(h?.median_duration_seconds, h?.prior_median_duration_seconds)}
                  definition="Median completed_at − started_at across real workouts that recorded a start time."
                />
                <Kpi
                  label="Sets per workout"
                  value={fmtNum(h?.median_sets_per_workout)}
                  sub={`P90: ${fmtNum(h?.p90_sets_per_workout)}`}
                  definition="Median count of logged sets (lift_set_logs rows) per completed workout in window."
                />
                <Kpi
                  label="Exercises per workout"
                  value={fmtNum(h?.median_exercises_per_workout)}
                  definition="Median exercise count on the workout's exercise list (completed_workouts.exercises array length)."
                />
                <Kpi
                  label="Median rest between sets"
                  value={fmtDuration(h?.median_rest_seconds)}
                  definition="Median of completed_workouts.average_rest_seconds — the only inter-set timing signal the schema keeps (lift_set_logs.recorded_at is stamped once per workout, not per set)."
                />
              </TileGrid>
              <TileGrid cols={2}>
                <Kpi
                  label="Total sets logged"
                  value={fmtNum(h?.total_sets_logged, { compact: true })}
                  deltaPct={delta(h?.total_sets_logged, h?.prior_total_sets_logged)}
                  definition="Sum of lift_set_logs rows attached to a real workout completed in window."
                />
                <Kpi
                  label="Total volume"
                  value={h?.total_volume_lbs != null ? `${fmtNum(h.total_volume_lbs, { compact: true })} lb` : "—"}
                  deltaPct={delta(h?.total_volume_lbs, h?.prior_total_volume_lbs)}
                  definition="Sum of weight_lbs × reps across sets with both fields logged. Undercounts bodyweight and time-based work, which has no weight value."
                />
              </TileGrid>
            </div>

            {/* ── Completion ───────────────────────────────────────────── */}
            <div>
              <SubHead title="Completion" />
              <Callout tone="warn" title="A true started-vs-completed abandonment rate isn't computable yet">
                active_workout_sessions is a heartbeat row keyed by user_id — it is overwritten on every heartbeat and
                deleted the moment a session ends, so it never held a history of workouts started. There is no other
                durable record of "a workout was started" anywhere in the schema. &ldquo;Live right now&rdquo; above
                (a fresh heartbeat) is the closest honest signal available; a real abandonment rate needs a
                started-workout history table fed from the mobile heartbeat path.
              </Callout>
              <TileGrid cols={2}>
                <Kpi
                  label="Scheduled workouts kept"
                  value={fmtPct(data.scheduled.completion_pct)}
                  higherIsBetter
                  definition="Of scheduled_workouts due in window (excluding cancelled), the share marked completed. The closest real adherence signal the schema has."
                  sub={`${fmtNum(data.scheduled.completed)} of ${fmtNum(data.scheduled.created)} scheduled`}
                />
                <Kpi
                  label="Rest days logged"
                  value={fmtNum(data.streaks.rest_days_logged_in_window)}
                  definition="Explicit rest-day check-ins (completed_workouts tagged 'rest_day') in window — a deliberate skip, not an abandonment."
                />
              </TileGrid>
            </div>

            {/* ── Workout sourcing mix ─────────────────────────────────── */}
            <div>
              <SubHead title="Workout sourcing mix" hint="How saved workouts got created, not which ones were later trained." />
              <RankedBars
                rows={data.sourcing_mix.map((r) => ({ label: r.label, value: r.value ?? 0 }))}
                emptyLabel="No workouts saved in this window."
              />
              <div className="mt-3">
                <Callout tone="neutral" title="Gaps in this picture (dev punchlist)">
                  Voice- and document-drafted workouts leave no origin marker once saved — voice_workouts.py and
                  document_workouts.py only ever return an editable draft; the eventual save goes through the
                  ordinary saved/completed-workout path with nothing recording where it came from. Creator/library
                  workouts (library_workouts) have no FK from saved_workouts or completed_workouts, so consumption
                  isn&rsquo;t joinable either. Coach-programmed workouts live in a parallel coaching_clients-keyed
                  schema with no link to profiles.id — tracked separately on the coaching board.
                </Callout>
              </div>
            </div>

            {/* ── Streaks ──────────────────────────────────────────────── */}
            <div>
              <SubHead title="Streaks" />
              <TileGrid cols={4}>
                <Kpi
                  label="Users with an active streak"
                  value={fmtPct(data.streaks.active_streak_share_pct)}
                  sub={`${fmtNum(data.streaks.users_with_active_streak)} of ${fmtNum(data.streaks.streak_eligible_users)} who've ever trained`}
                  definition="Share of users with at least one completed_workouts row whose current streak is >= 1 day, as of now."
                />
                <Kpi
                  label="Longest streak (all-time)"
                  value={`${fmtNum(data.streaks.longest_streak_days_max)} d`}
                  definition="The single longest current-or-past streak across all users, in days."
                />
                <Kpi
                  label="Freezes consumed"
                  value={fmtNum(data.streaks.freezes_consumed_in_window)}
                  sub={`${fmtNum(data.streaks.freezes_earned_in_window)} earned in window`}
                  definition="profile_streak_freezes rows spent in window — each one is a streak that would otherwise have broken that day."
                />
                <Kpi
                  label="Freeze balance outstanding"
                  value={fmtNum(data.streaks.freeze_balance_outstanding)}
                  definition="Unconsumed freezes across all users right now (not window-scoped)."
                />
              </TileGrid>
              <div className="mt-4">
                <SubHead title="Current streak distribution" />
                <RankedBars
                  rows={data.streaks.current_streak_distribution.map((r) => ({ label: r.label, value: r.value ?? 0 }))}
                  emptyLabel="No streak data yet."
                />
              </div>
            </div>

            {/* ── Cardio ───────────────────────────────────────────────── */}
            <div>
              <SubHead title="Cardio" />
              <TileGrid cols={4}>
                <Kpi
                  label="Cardio sessions"
                  value={fmtNum(data.cardio.sessions_total)}
                  deltaPct={delta(data.cardio.sessions_total, data.cardio.prior_sessions_total)}
                  definition="user_cardio_logs rows created in window (run/walk/bike/row/etc.)."
                />
                <Kpi
                  label="GPS-tracked"
                  value={fmtNum(data.cardio.gps_sessions)}
                  sub={`${fmtNum(data.cardio.quicklog_sessions)} quick-logged`}
                  definition="Sessions with a downsampled GPS route recorded, vs. quick-logged (no route)."
                />
                <Kpi
                  label="Total distance"
                  value={data.cardio.total_distance_mi != null ? `${fmtNum(data.cardio.total_distance_mi, { compact: true })} mi` : "—"}
                  definition="Distance summed across sessions that recorded one, normalized to miles (km × 0.621371)."
                />
                <Kpi
                  label="Total duration"
                  value={fmtDuration((data.cardio.total_duration_min ?? 0) * 60)}
                  definition="Sum of user_cardio_logs.duration_min across the window."
                />
              </TileGrid>
            </div>

            {/* ── Progress-tracking adoption ───────────────────────────── */}
            <div>
              <SubHead title="Progress-tracking adoption" hint="Share of active loggers who also tracked each metric." />
              <TileGrid cols={3}>
                <Kpi
                  label="Body weight"
                  value={fmtPct(data.tracking.body_weight_adoption_pct)}
                  sub={`${fmtNum(data.tracking.body_weight_users)} users`}
                  definition="Active loggers with >= 1 body_weight_entries row in window, as a share of active loggers."
                />
                <Kpi
                  label="Waist"
                  value={fmtPct(data.tracking.waist_adoption_pct)}
                  sub={`${fmtNum(data.tracking.waist_users)} users`}
                  definition="Active loggers with >= 1 body_waist_entries row in window, as a share of active loggers."
                />
                <Kpi
                  label="Daily check-ins"
                  value={fmtPct(data.tracking.checkin_adoption_pct)}
                  sub={`${fmtNum(data.tracking.checkin_users)} users`}
                  definition="Active loggers with >= 1 daily_checkins row in window, as a share of active loggers. (No general progress-photo table exists — coaching_daily_checkins.photo_urls is coaching-client only.)"
                />
              </TileGrid>
              <div className="mt-3">
                <TileGrid cols={2}>
                  <Kpi
                    label="Retained: trackers"
                    value={fmtPct(data.tracking.retention_trackers_pct)}
                    definition="Of users who trained last window AND logged weight/waist/check-in that same window, the share who also trained this window."
                  />
                  <Kpi
                    label="Retained: non-trackers"
                    value={fmtPct(data.tracking.retention_non_trackers_pct)}
                    definition="Same cohort definition, for users who trained last window but logged no weight/waist/check-in."
                  />
                </TileGrid>
              </div>
              <p className="mt-2 text-xs text-text-muted">
                Correlation, not causation: trackers and non-trackers aren&rsquo;t randomly assigned, so this compares two
                observed groups rather than proving tracking causes retention.
              </p>
            </div>

            {/* ── Exercise catalogue reality ───────────────────────────── */}
            <div>
              <SubHead title="Exercise catalogue reality" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <SubHead title="Most-logged exercises" right={<span className="text-xs text-text-muted">By sets in window</span>} />
                  <RankedBars
                    rows={data.catalogue.top_exercises.map((r) => ({ label: r.label, value: r.value ?? 0 }))}
                    emptyLabel="No sets logged in this window."
                  />
                </div>
                <div>
                  <SubHead
                    title="Unmatched exercise searches"
                    right={<span className="text-xs text-text-muted">{fmtNum(data.catalogue.unmatched_queries_seen_in_window)} distinct queries seen</span>}
                  />
                  <RankedBars
                    rows={data.catalogue.top_unmatched.map((r) => ({ label: r.label, value: r.value ?? 0 }))}
                    emptyLabel="No unreviewed unmatched queries in this window."
                    valueFormat={(v) => `${fmtNum(v)}×`}
                  />
                </div>
              </div>
              <div className="mt-3">
                <Callout tone="warn" title="Direct dev work list">
                  Each row above is a real exercise users searched for that the catalogue couldn&rsquo;t resolve
                  (unmatched_exercise_queries, unreviewed only), ranked by lifetime hit count. {fmtNum(data.catalogue.new_exercise_suggestions)} new
                  entries also came in via the public exercise-suggestion form this window.
                </Callout>
              </div>
            </div>

            {/* ── PRs ──────────────────────────────────────────────────── */}
            <div>
              <SubHead title="Personal records" hint="Proxy for the product actually producing results." />
              <TileGrid cols={2}>
                <Kpi
                  label="PRs set in window"
                  value={fmtNum(data.prs.prs_in_window)}
                  deltaPct={delta(data.prs.prs_in_window, data.prs.prior_prs_in_window)}
                  definition="Logged sets whose weight beat every earlier weight logged for that user + exercise (derived from lift_set_logs; there is no dedicated PR event table). Weighted lifts only — bodyweight rep PRs aren't counted."
                />
              </TileGrid>
            </div>
          </>
        ) : (
          <Unavailable label="No engagement data yet." />
        )}
      </SectionBody>
    </BoardSection>
  );
}
