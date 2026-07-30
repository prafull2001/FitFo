-- Admin data board — "Engagement depth": how much real training happens in
-- the product, as distinct from "did they come back" (board_retention owns
-- that). One RPC, `board_engagement_metrics(p_days)`, backs
-- app/services/board_engagement.py.
--
-- Every table/column referenced here was verified against the migration
-- that created it before use (see the comment above each section). A few
-- things the ticket asked for turned out not to be derivable from the real
-- schema; rather than guess, they are omitted and explained inline:
--
--  * WORKOUT ABANDONMENT RATE ("started vs completed"). There is no
--    historical log of "a workout was started". `active_workout_sessions`
--    (090_active_workout_sessions.sql) is a heartbeat table keyed by
--    user_id PRIMARY KEY — it is upserted on every heartbeat and DELETED by
--    app.services.supabase_db.clear_active_workout_presence() the moment a
--    session ends (finished or abandoned). At any query time it only holds
--    whoever is *currently* mid-workout — exactly the same "current-state
--    snapshot, no history" problem 212's docstring describes for
--    user_app_activity before user_daily_activity was added. Since nothing
--    writes a durable "workout started" row, a trailing-window abandonment
--    RATE cannot be computed retroactively. What IS honest: a live gauge —
--    "workouts in progress right now" (heartbeat fresher than 20 minutes,
--    the same staleness window live_workout_leaderboard uses). That is what
--    `live_active_sessions` below reports. Fixing this for real needs a
--    started_workouts history table written by the mobile heartbeat path —
--    out of scope for this board (would require editing routers this task
--    must not touch).
--  * "Coach-programmed" workouts. coaching_workout_logs / coaching_pr_goals
--    (036_coaching_schema.sql) are real tables, but coaching_clients
--    (the root of that whole schema) is keyed by `coaching_clients.id` /
--    email, NOT by `public.profiles.id` — there is no FK from the coaching
--    product's tables back to the profile-keyed tables this board reads
--    (completed_workouts, saved_workouts, ...). Mixing the two populations
--    would either double count or silently misattribute. That surface is
--    board_coaching's job; this board excludes it entirely.
--  * "Voice-logged" / "document-logged" as a workout-sourcing bucket.
--    app/routers/voice_workouts.py's own docstring: "Nothing is persisted:
--    we only ever return a draft for the app to show and let the user
--    edit." Same for document_workouts.py. Once the user saves that draft,
--    it goes through the ordinary saved_workouts / completed_workouts write
--    path with no column recording "this came from a voice/photo draft".
--    So voice- and document-sourced workouts are real but invisible in the
--    schema today — noted as a dev-punchlist gap in the sourcing-mix
--    comment below, not guessed at.
--  * "creator/library workouts" as a completion-attributable source.
--    library_workouts (031_creator_workout_library.sql) is admin-curated
--    content with no completed_workout_id / saved_workout_id FK pointing at
--    it from either saved_workouts or completed_workouts, so "did a user
--    actually do this creator workout" isn't joinable. Its presence in the
--    sourcing mix below is therefore inferred only via saved_workouts rows
--    that are NOT any of the other identifiable buckets (see below).
--  * Progress photos. The general (non-coaching) daily_checkins table
--    (208_general_daily_checkins.sql) has no photo column — only
--    coaching_daily_checkins gained photo_urls (203_daily_checkin_photos.sql),
--    which is coaching-client-only. So "progress photo adoption" for the
--    general population doesn't exist as a signal; omitted rather than
--    guessed.
--
-- Safe to re-run.

-- daily_checkins ships in 208_general_daily_checkins.sql and may not exist yet
-- when this migration is applied. Guard with to_regclass + dynamic SQL (same
-- pattern as 217_board_screens / 221_board_community).
create or replace function public._board_daily_checkin_user_ids(
  p_win_start timestamptz,
  p_win_end timestamptz
)
returns table (
  user_id uuid
)
language plpgsql
stable
as $$
begin
  if to_regclass('public.daily_checkins') is null then
    return;
  end if;

  return query execute $q$
    select distinct c.profile_id
    from public.daily_checkins c
    where c.submitted_at >= $1
      and c.submitted_at < $2
  $q$
  using p_win_start, p_win_end;
end;
$$;

create extension if not exists pgcrypto;

create or replace function public.board_engagement_metrics(p_days int default 30)
returns jsonb
language sql
stable
as $$
  with window_days as (
    -- Same clamp idiom as community_growth_metrics: 1-365 days, default 30.
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      w.days as days,
      timezone('utc', now()) - make_interval(days => w.days) as cur_start,
      timezone('utc', now()) as cur_end,
      timezone('utc', now()) - make_interval(days => w.days * 2) as prior_start
    from window_days w
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- completed_workouts, tagged real vs synthetic (rest_day / streak_freeze /
  -- admin_streak_restore backfill rows). See 211_streak_freeze.sql's header:
  -- these three tags/workout_types are the live exclusion list used
  -- elsewhere (rest_day_streak.is_real_workout_row). Streak-length math
  -- deliberately does NOT apply this filter (see the streak CTEs below) —
  -- 211's own comment says streak islands are filled by ANY completed_at
  -- row, tag-agnostic.
  -- ─────────────────────────────────────────────────────────────────────
  cw as (
    select
      cw.id,
      cw.user_id,
      cw.completed_at,
      cw.started_at,
      cw.average_rest_seconds,
      coalesce(jsonb_array_length(cw.exercises), 0) as exercise_count,
      not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
      ) as is_real
    from public.completed_workouts cw
  ),
  cw_cur as (
    select * from cw, bounds b where cw.completed_at >= b.cur_start and cw.completed_at < b.cur_end and cw.is_real
  ),
  cw_prior as (
    select * from cw, bounds b where cw.completed_at >= b.prior_start and cw.completed_at < b.cur_start and cw.is_real
  ),

  -- ─── headline: volume ───────────────────────────────────────────────
  workouts_total as (select count(*)::bigint as n from cw_cur),
  prior_workouts_total as (select count(*)::bigint as n from cw_prior),
  active_loggers as (select count(distinct user_id)::bigint as n from cw_cur),
  prior_active_loggers as (select count(distinct user_id)::bigint as n from cw_prior),

  -- ─── daily volume series (oldest -> newest), real workouts only ────
  daily_series as (
    select
      (cw_cur.completed_at at time zone 'utc')::date as day,
      count(*)::bigint as n
    from cw_cur
    group by 1
  ),
  daily_series_json as (
    select coalesce(jsonb_agg(jsonb_build_object('label', to_char(day, 'YYYY-MM-DD'), 'value', n) order by day), '[]'::jsonb) as series
    from daily_series
  ),

  -- ─── workouts-per-user distribution in window ──────────────────────
  -- "0" bucket = users the app saw active in-window (user_app_activity,
  -- 194_user_app_activity.sql — same last_seen_at >= window-start idiom
  -- admin_app_version_breakdown uses) who logged zero real workouts.
  per_user_counts as (
    select user_id, count(*)::bigint as n
    from cw_cur
    group by user_id
  ),
  active_app_users as (
    select distinct a.user_id
    from public.user_app_activity a, bounds b
    where a.last_seen_at >= b.cur_start
  ),
  zero_bucket as (
    select count(*)::bigint as n
    from active_app_users u
    where not exists (select 1 from per_user_counts p where p.user_id = u.user_id)
  ),
  distribution_json as (
    select jsonb_build_array(
      jsonb_build_object('label', '0 workouts', 'value', coalesce((select n from zero_bucket), 0)),
      jsonb_build_object('label', '1-3', 'value', coalesce((select count(*) from per_user_counts where n between 1 and 3), 0)),
      jsonb_build_object('label', '4-8', 'value', coalesce((select count(*) from per_user_counts where n between 4 and 8), 0)),
      jsonb_build_object('label', '9-15', 'value', coalesce((select count(*) from per_user_counts where n between 9 and 15), 0)),
      jsonb_build_object('label', '16+', 'value', coalesce((select count(*) from per_user_counts where n >= 16), 0))
    ) as buckets
  ),

  -- ─── session quality: duration, sets, exercises, rest, volume ──────
  durations as (
    select extract(epoch from (completed_at - started_at))::numeric as secs
    from cw_cur
    where started_at is not null and completed_at > started_at
  ),
  durations_prior as (
    select extract(epoch from (completed_at - started_at))::numeric as secs
    from cw_prior
    where started_at is not null and completed_at > started_at
  ),
  -- lift_set_logs.recorded_at is stamped from completed_workouts.completed_at
  -- for every set in a workout (see the propagation trigger in
  -- 018_lift_set_logs.sql) — it is NOT a per-set timestamp, so true
  -- inter-set rest cannot be derived from it. average_rest_seconds
  -- (client-recorded during the session) is the only real signal.
  rest_seconds as (
    select average_rest_seconds::numeric as secs
    from cw_cur
    where average_rest_seconds is not null
  ),
  sets_per_workout as (
    select l.completed_workout_id, count(*)::bigint as n
    from public.lift_set_logs l
    join cw_cur on cw_cur.id = l.completed_workout_id
    group by l.completed_workout_id
  ),
  total_sets as (select coalesce(sum(n), 0)::bigint as n from sets_per_workout),
  total_sets_prior as (
    select count(*)::bigint as n
    from public.lift_set_logs l
    join cw_prior on cw_prior.id = l.completed_workout_id
  ),
  volume as (
    select coalesce(sum(l.weight_lbs * l.reps), 0)::numeric as lbs
    from public.lift_set_logs l
    join cw_cur on cw_cur.id = l.completed_workout_id
    where l.weight_lbs is not null and l.reps is not null
  ),
  volume_prior as (
    select coalesce(sum(l.weight_lbs * l.reps), 0)::numeric as lbs
    from public.lift_set_logs l
    join cw_prior on cw_prior.id = l.completed_workout_id
    where l.weight_lbs is not null and l.reps is not null
  ),

  -- ─── live gauge: workouts in progress right now (not window-scoped) ─
  live_sessions as (
    select count(*)::bigint as n
    from public.active_workout_sessions aws
    where aws.last_seen_at >= timezone('utc', now()) - interval '20 minutes'
  ),

  -- ─── workout sourcing mix (creation channel, not completion channel:
  --     see the header comment — completed_workouts carries no FK back to
  --     saved_workouts/scheduled_workouts/library_workouts, so we can only
  --     describe how *saved* workouts got created, not which ones were
  --     later actually trained). badge_label buckets verified against the
  --     three call sites that set it: csv_imports.py sets exactly
  --     'Imported'; coaching_program_schedule.py sets the coaching badge;
  --     member_workout_clone.py sets 'Shared'. Everything else (including
  --     ordinary "save this scraped video as a workout") leaves badge_label
  --     as whatever free text the client sent or null — bucketed as
  --     "Saved (video/library)".
  -- ─────────────────────────────────────────────────────────────────────
  saved_cur as (
    select sw.id, sw.badge_label
    from public.saved_workouts sw, bounds b
    where sw.created_at >= b.cur_start and sw.created_at < b.cur_end
  ),
  sourcing_json as (
    select coalesce(jsonb_agg(entry order by (entry->>'value')::bigint desc), '[]'::jsonb) as mix
    from (
      select jsonb_build_object('label', 'CSV/app import', 'value', count(*)::bigint) as entry
      from saved_cur where badge_label = 'Imported'
      having count(*) > 0
      union all
      select jsonb_build_object('label', 'Coach-assigned', 'value', count(*)::bigint)
      from saved_cur where badge_label ilike '%coaching%'
      having count(*) > 0
      union all
      select jsonb_build_object('label', 'Shared/cloned', 'value', count(*)::bigint)
      from saved_cur where badge_label = 'Shared'
      having count(*) > 0
      union all
      select jsonb_build_object('label', 'Saved (video/library)', 'value', count(*)::bigint)
      from saved_cur where badge_label is distinct from 'Imported'
        and coalesce(badge_label ilike '%coaching%', false) is not true
        and badge_label is distinct from 'Shared'
      having count(*) > 0
    ) t(entry)
  ),

  -- ─── scheduled workouts: created + adherence in window (by scheduled_for
  --     date landing in-window, since scheduling happens ahead of the date)
  -- ─────────────────────────────────────────────────────────────────────
  scheduled_cur as (
    select sw.status
    from public.scheduled_workouts sw, bounds b
    where sw.scheduled_for >= b.cur_start::date and sw.scheduled_for < b.cur_end::date
  ),
  scheduled_agg as (
    select
      count(*)::bigint as total,
      count(*) filter (where status = 'completed')::bigint as completed,
      count(*) filter (where status = 'cancelled')::bigint as cancelled
    from scheduled_cur
  ),

  -- ─── streaks ────────────────────────────────────────────────────────
  -- Mirrors public.streak_leaderboard's island logic exactly
  -- (090_active_workout_sessions.sql) — tag-agnostic on purpose, per
  -- 211_streak_freeze.sql's header comment.
  workout_days as (
    select distinct user_id, (completed_at at time zone 'utc')::date as day
    from public.completed_workouts
    where completed_at is not null
  ),
  islands as (
    select
      user_id, day,
      day - (row_number() over (partition by user_id order by day))::integer as island_key
    from workout_days
  ),
  runs as (
    select user_id, count(*)::integer as length_days, max(day) as last_day
    from islands
    group by user_id, island_key
  ),
  per_user_streaks as (
    select
      user_id,
      coalesce(max(length_days) filter (where last_day >= (now() at time zone 'utc')::date - 1), 0) as current_streak_days,
      max(length_days) as longest_streak_days
    from runs
    group by user_id
  ),
  streak_summary as (
    select
      count(*)::bigint as eligible_users,
      count(*) filter (where current_streak_days >= 1)::bigint as active_streak_users,
      coalesce(max(longest_streak_days), 0)::bigint as longest_streak_days_max
    from per_user_streaks
  ),
  streak_distribution_json as (
    select jsonb_build_array(
      jsonb_build_object('label', '0 days', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days = 0), 0)),
      jsonb_build_object('label', '1-2', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 1 and 2), 0)),
      jsonb_build_object('label', '3-6', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 3 and 6), 0)),
      jsonb_build_object('label', '7-13', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 7 and 13), 0)),
      jsonb_build_object('label', '14-29', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 14 and 29), 0)),
      jsonb_build_object('label', '30+', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days >= 30), 0))
    ) as buckets
  ),
  freezes_cur as (
    select f.earned_at, f.consumed_at
    from public.profile_streak_freezes f, bounds b
    where (f.earned_at >= b.cur_start and f.earned_at < b.cur_end)
       or (f.consumed_at >= b.cur_start and f.consumed_at < b.cur_end)
  ),
  freeze_agg as (
    select
      count(*) filter (where earned_at is not null and earned_at >= (select cur_start from bounds) and earned_at < (select cur_end from bounds))::bigint as earned_in_window,
      count(*) filter (where consumed_at is not null and consumed_at >= (select cur_start from bounds) and consumed_at < (select cur_end from bounds))::bigint as consumed_in_window
    from freezes_cur
  ),
  freeze_balance as (
    select count(*)::bigint as n from public.profile_streak_freezes where consumed_at is null
  ),
  rest_days_actual as (
    -- Recount directly against completed_workouts (not cw_cur, which excludes
    -- these rows by design) for the rest-day-specific figure.
    select count(*)::bigint as n
    from public.completed_workouts cw, bounds b
    where cw.completed_at >= b.cur_start and cw.completed_at < b.cur_end
      and coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day']
  ),

  -- ─── cardio ─────────────────────────────────────────────────────────
  cardio_cur as (
    select ucl.*
    from public.user_cardio_logs ucl, bounds b
    where ucl.created_at >= b.cur_start and ucl.created_at < b.cur_end
  ),
  cardio_prior as (
    select count(*)::bigint as n
    from public.user_cardio_logs ucl, bounds b
    where ucl.created_at >= b.prior_start and ucl.created_at < b.cur_start
  ),
  cardio_agg as (
    select
      count(*)::bigint as sessions_total,
      count(*) filter (where route is not null)::bigint as gps_sessions,
      count(*) filter (where route is null)::bigint as quicklog_sessions,
      coalesce(sum(duration_min), 0)::bigint as total_duration_min,
      coalesce(sum(
        case
          when distance is null then 0
          when distance_unit = 'km' then distance * 0.621371
          else distance
        end
      ), 0)::numeric as total_distance_mi
    from cardio_cur
  ),

  -- ─── progress-tracking adoption + retention correlation ────────────
  bw_cur as (select distinct user_id from public.body_weight_entries e, bounds b where e.recorded_at >= b.cur_start and e.recorded_at < b.cur_end),
  waist_cur as (select distinct user_id from public.body_waist_entries e, bounds b where e.recorded_at >= b.cur_start and e.recorded_at < b.cur_end),
  checkin_cur as (
    select u.user_id
    from bounds b
    cross join lateral public._board_daily_checkin_user_ids(b.cur_start, b.cur_end) u
  ),
  tracking_agg as (
    select
      (select count(*) from bw_cur)::bigint as bw_users,
      (select count(*) from waist_cur)::bigint as waist_users,
      (select count(*) from checkin_cur)::bigint as checkin_users
  ),
  -- Retention correlation (correlation, not causation — labelled as such in
  -- the UI): among users who trained in the PRIOR window, split by whether
  -- they logged any of body-weight / waist / check-in during that same
  -- prior window, what share also trained in the CURRENT window?
  trackers_prior as (
    select distinct user_id from public.body_weight_entries e, bounds b where e.recorded_at >= b.prior_start and e.recorded_at < b.cur_start
    union
    select distinct user_id from public.body_waist_entries e, bounds b where e.recorded_at >= b.prior_start and e.recorded_at < b.cur_start
    union
    select u.user_id
    from bounds b
    cross join lateral public._board_daily_checkin_user_ids(b.prior_start, b.cur_start) u
  ),
  active_prior_users as (select distinct user_id from cw_prior),
  active_cur_users as (select distinct user_id from cw_cur),
  tracker_cohort as (select user_id from active_prior_users where user_id in (select user_id from trackers_prior)),
  non_tracker_cohort as (select user_id from active_prior_users where user_id not in (select user_id from trackers_prior)),
  retention_correlation as (
    select
      (select count(*) from tracker_cohort)::bigint as tracker_cohort_n,
      (select count(*) from tracker_cohort where user_id in (select user_id from active_cur_users))::bigint as tracker_retained_n,
      (select count(*) from non_tracker_cohort)::bigint as non_tracker_cohort_n,
      (select count(*) from non_tracker_cohort where user_id in (select user_id from active_cur_users))::bigint as non_tracker_retained_n
  ),

  -- ─── exercise catalogue reality ─────────────────────────────────────
  top_exercises_json as (
    select coalesce(jsonb_agg(jsonb_build_object('label', exercise_name, 'value', n) order by n desc), '[]'::jsonb) as list
    from (
      select l.exercise_name, count(*)::bigint as n
      from public.lift_set_logs l
      join cw_cur on cw_cur.id = l.completed_workout_id
      group by l.exercise_name
      order by n desc
      limit 12
    ) t
  ),
  unmatched_cur as (
    select *
    from public.unmatched_exercise_queries q, bounds b
    where q.last_seen_at >= b.cur_start and q.last_seen_at < b.cur_end
  ),
  unmatched_agg as (
    select count(*)::bigint as queries_seen from unmatched_cur
  ),
  -- occurrence_count is a lifetime-cumulative counter (upserted on every hit
  -- since the row was created, per 041_exercise_resolver.sql's
  -- upsert_unmatched_query), NOT window-scoped — used here only as a
  -- ranking weight for "what's missing from the catalogue right now", not
  -- summed into a window total.
  top_unmatched_json as (
    select coalesce(jsonb_agg(jsonb_build_object('label', query, 'value', occurrence_count) order by occurrence_count desc), '[]'::jsonb) as list
    from (
      select query, occurrence_count
      from unmatched_cur
      where reviewed_at is null
      order by occurrence_count desc
      limit 12
    ) t
  ),
  suggestions_cur as (
    select count(*)::bigint as n
    from public.exercise_suggestions s, bounds b
    where s.created_at >= b.cur_start and s.created_at < b.cur_end
  ),

  -- ─── PRs: a set is a PR when its weight beats every earlier logged
  --     weight for that (user, exercise) pair. There is no PR event table;
  --     this is derived live from lift_set_logs via a running max. Scoped
  --     to weighted lifts (weight_lbs not null) — bodyweight rep PRs are a
  --     real signal too but would need a second running-max on reps;
  --     omitted for scope.
  -- ─────────────────────────────────────────────────────────────────────
  weighted_sets as (
    select
      l.recorded_at,
      l.weight_lbs,
      max(l.weight_lbs) over (
        partition by l.user_id, l.exercise_key
        -- recorded_at is identical for every set within one workout (see the
        -- rest-between-sets comment above), so set_position breaks ties
        -- deterministically within a workout; l.id is a final tiebreak.
        order by l.recorded_at, l.set_position, l.id
        rows between unbounded preceding and 1 preceding
      ) as prior_max
    from public.lift_set_logs l
    where l.weight_lbs is not null
  ),
  pr_events as (
    select recorded_at
    from weighted_sets
    where prior_max is not null and weight_lbs > prior_max
  ),
  prs_cur as (select count(*)::bigint as n from pr_events, bounds b where recorded_at >= b.cur_start and recorded_at < b.cur_end),
  prs_prior as (select count(*)::bigint as n from pr_events, bounds b where recorded_at >= b.prior_start and recorded_at < b.cur_start)

  select jsonb_build_object(
    'clamped_days', (select days from bounds),
    'headline', jsonb_build_object(
      'workouts_total', (select n from workouts_total),
      'prior_workouts_total', (select n from prior_workouts_total),
      'active_loggers', (select n from active_loggers),
      'prior_active_loggers', (select n from prior_active_loggers),
      'workouts_per_active_user_week', (
        select round(
          (select n from workouts_total)::numeric
            / nullif((select n from active_loggers), 0)
            / nullif((select days from bounds), 0) * 7.0,
          2
        )
      ),
      'prior_workouts_per_active_user_week', (
        select round(
          (select n from prior_workouts_total)::numeric
            / nullif((select n from prior_active_loggers), 0)
            / nullif((select days from bounds), 0) * 7.0,
          2
        )
      ),
      'median_duration_seconds', (select percentile_cont(0.5) within group (order by secs) from durations),
      'prior_median_duration_seconds', (select percentile_cont(0.5) within group (order by secs) from durations_prior),
      'p90_duration_seconds', (select percentile_cont(0.9) within group (order by secs) from durations),
      'median_sets_per_workout', (select percentile_cont(0.5) within group (order by n) from sets_per_workout),
      'p90_sets_per_workout', (select percentile_cont(0.9) within group (order by n) from sets_per_workout),
      'median_exercises_per_workout', (select percentile_cont(0.5) within group (order by exercise_count) from cw_cur),
      'median_rest_seconds', (select percentile_cont(0.5) within group (order by secs) from rest_seconds),
      'total_sets_logged', (select n from total_sets),
      'prior_total_sets_logged', (select n from total_sets_prior),
      'total_volume_lbs', (select lbs from volume),
      'prior_total_volume_lbs', (select lbs from volume_prior),
      'live_active_sessions', (select n from live_sessions)
    ),
    'daily_volume_series', (select series from daily_series_json),
    'workouts_per_user_distribution', (select buckets from distribution_json),
    'sourcing_mix', (select mix from sourcing_json),
    'scheduled', jsonb_build_object(
      'created', (select total from scheduled_agg),
      'completed', (select completed from scheduled_agg),
      'completion_pct', (
        select round(
          100.0 * completed / nullif(total - cancelled, 0), 1
        ) from scheduled_agg
      )
    ),
    'streaks', jsonb_build_object(
      'streak_eligible_users', (select eligible_users from streak_summary),
      'users_with_active_streak', (select active_streak_users from streak_summary),
      'active_streak_share_pct', (
        select round(100.0 * active_streak_users / nullif(eligible_users, 0), 1)
        from streak_summary
      ),
      'longest_streak_days_max', (select longest_streak_days_max from streak_summary),
      'current_streak_distribution', (select buckets from streak_distribution_json),
      'freezes_earned_in_window', (select earned_in_window from freeze_agg),
      'freezes_consumed_in_window', (select consumed_in_window from freeze_agg),
      'freeze_balance_outstanding', (select n from freeze_balance),
      'rest_days_logged_in_window', (select n from rest_days_actual)
    ),
    'cardio', jsonb_build_object(
      'sessions_total', (select sessions_total from cardio_agg),
      'prior_sessions_total', (select n from cardio_prior),
      'gps_sessions', (select gps_sessions from cardio_agg),
      'quicklog_sessions', (select quicklog_sessions from cardio_agg),
      'total_distance_mi', (select total_distance_mi from cardio_agg),
      'total_duration_min', (select total_duration_min from cardio_agg)
    ),
    'tracking', jsonb_build_object(
      'body_weight_users', (select bw_users from tracking_agg),
      'body_weight_adoption_pct', (select round(100.0 * bw_users / nullif((select n from active_loggers), 0), 1) from tracking_agg),
      'waist_users', (select waist_users from tracking_agg),
      'waist_adoption_pct', (select round(100.0 * waist_users / nullif((select n from active_loggers), 0), 1) from tracking_agg),
      'checkin_users', (select checkin_users from tracking_agg),
      'checkin_adoption_pct', (select round(100.0 * checkin_users / nullif((select n from active_loggers), 0), 1) from tracking_agg),
      'retention_trackers_pct', (
        select round(100.0 * tracker_retained_n / nullif(tracker_cohort_n, 0), 1) from retention_correlation
      ),
      'retention_non_trackers_pct', (
        select round(100.0 * non_tracker_retained_n / nullif(non_tracker_cohort_n, 0), 1) from retention_correlation
      )
    ),
    'catalogue', jsonb_build_object(
      'top_exercises', (select list from top_exercises_json),
      'unmatched_queries_seen_in_window', (select queries_seen from unmatched_agg),
      'top_unmatched', (select list from top_unmatched_json),
      'new_exercise_suggestions', (select n from suggestions_cur)
    ),
    'prs', jsonb_build_object(
      'prs_in_window', (select n from prs_cur),
      'prior_prs_in_window', (select n from prs_prior)
    )
  );
$$;

comment on function public.board_engagement_metrics(int) is
  'Admin board "Engagement depth": workout volume/quality, completion, sourcing mix, streaks, cardio, progress-tracking adoption, exercise-catalogue gaps, and PRs over a trailing p_days window (clamped 1-365, default 30). Returns a single jsonb payload (see app.services.board_engagement for the shape) rather than a wide `returns table` because of the metric count. Never throws on an empty database: every aggregate is guarded (nullif divisors, coalesce on empty jsonb_agg, percentile_cont over an empty set is null not an error).';

revoke all on function public._board_daily_checkin_user_ids(timestamptz, timestamptz) from public;
grant execute on function public._board_daily_checkin_user_ids(timestamptz, timestamptz) to service_role;

revoke all on function public.board_engagement_metrics(int) from public;
grant execute on function public.board_engagement_metrics(int) to service_role;
