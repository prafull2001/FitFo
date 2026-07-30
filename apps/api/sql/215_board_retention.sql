-- Retention & cohorts for the admin data board.
--
-- ============================================================================
-- THE ACTIVITY-SIGNAL PROBLEM (read this before touching any number below)
-- ============================================================================
-- There are two candidate definitions of "the user did something" and they
-- are NOT interchangeable:
--
--   1. public.completed_workouts — a real product action (a logged workout).
--      Available retroactively since day one of the app, because the table
--      itself has always existed. This is the PRIMARY signal for every
--      cohort/retention number in this file, precisely because it is honest
--      on day one: it does not depend on any tracking migration having been
--      live when a user actually did the thing.
--   2. public.user_daily_activity (194/212) — day-bucketed app-open history.
--      It only starts counting from whenever 212_community_growth_metrics.sql
--      shipped to a given environment; there is no way to backfill "was this
--      user in the app on 2024-03-01" retroactively. Any retention number
--      built on it is only valid for cohorts that signed up ON OR AFTER
--      `min(activity_date)` — see app_open_history / app_open_retention
--      below, which is returned separately and explicitly labelled, never
--      blended into the completed_workouts numbers.
--
-- Every cohort grid, curve, and classic Dx rate in this file is built on
-- completed_workouts UNLESS its name starts with app_open_.
--
-- Two further wrinkles specific to completed_workouts, both already solved
-- elsewhere in this codebase and reused here rather than reinvented:
--
--   * "Qualifying activity" (a real product action) EXCLUDES synthetic rows
--     tagged rest_day / admin_streak_restore / streak_freeze — see
--     181_rest_day_exclude_score_totals.sql and 211_streak_freeze.sql. Those
--     rows exist to keep a streak island unbroken, not because the user
--     trained. `real_activity_rows` / `real_activity_days` below apply that
--     same exclusion idiom. This is used for every cohort/retention/power-
--     user number in this file.
--   * Streak LENGTH, by contrast, is tag-agnostic by design (a rest day or a
--     spent freeze is supposed to keep the streak alive) — see the header
--     comment in 211_streak_freeze.sql and public.streak_leaderboard
--     (087/106/200). `all_activity_days` below mirrors that tag-agnostic
--     definition and is used ONLY for the streak distribution/survival
--     numbers, independently of streak_leaderboard's own (currently
--     uncertain-state, per 211's hazard note) implementation — this function
--     does not call or depend on streak_leaderboard.
--
-- profiles has no stored streak or signup-cohort columns (002_profiles.sql
-- is just id/full_name/phone/created_at/updated_at) — `profiles.created_at`
-- is used as the signup instant, and streak length is derived fresh here
-- from completed_workouts, same as everywhere else in the codebase.
--
-- coaching_streaks (036_coaching_schema.sql) was considered and rejected as a
-- signal for this section: it is keyed by coaching_clients.id, i.e. paid
-- coaching clients only, not the general signup cohort this section reports
-- on. Mixing it in would silently shrink the denominator to a tiny paid
-- subset. Omitted on purpose.
--
-- ============================================================================
-- Every aggregate is coalesced/nullif-guarded so this never throws on an
-- empty database. Cohort grid cells for periods that have not yet elapsed
-- are returned as JSON null (not 0) — see the "not yet elapsed" checks below;
-- CohortHeatmap on the frontend renders null as an empty cell, which is the
-- only honest way to draw an incomplete cohort-chart.
--
-- Safe to re-run.

create or replace function public.board_retention_metrics(p_days int default 30)
returns table (
  weekly_cohorts          jsonb,
  monthly_cohorts         jsonb,
  classic_retention       jsonb,
  first_week_behavior     jsonb,
  rolling_retention_curve jsonb,
  resurrection            jsonb,
  streak_distribution     jsonb,
  streak_survival         jsonb,
  freeze_stats            jsonb,
  power_user_bands        jsonb,
  mau_total               bigint,
  app_open_history_start  date,
  app_open_retention      jsonb,
  total_users             bigint
)
language sql
stable
as $$
  with
  -- Clamp like every other board RPC (community_growth_metrics,
  -- admin_app_version_breakdown): 1-365 days, default 30.
  window_days as (
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  now_ref as (
    select (timezone('utc', now()))::date as d
  ),
  window_bounds as (
    -- window_start..today is an inclusive p_days-wide trailing window.
    select w.days as days, nr.d as today, (nr.d - w.days + 1) as window_start
    from window_days w cross join now_ref nr
  ),

  -- ---------------------------------------------------------------------
  -- Base facts
  -- ---------------------------------------------------------------------
  signups as (
    select
      p.id as user_id,
      (p.created_at at time zone 'utc')::date as signup_date
    from public.profiles p
  ),
  real_activity_rows as (
    -- One row per qualifying (real, non-synthetic) completed_workouts row,
    -- NOT deduplicated by day — used where session frequency matters
    -- (first-week workout count, weekly session-count power bands).
    select
      cw.user_id,
      (cw.completed_at at time zone 'utc')::date as day
    from public.completed_workouts cw
    where cw.completed_at is not null
      and not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
      )
  ),
  real_activity_days as (
    -- Distinct (user_id, day) — used for every "was this user active that
    -- day/week/month" boolean check.
    select distinct user_id, day from real_activity_rows
  ),
  all_activity_days as (
    -- Tag-agnostic (streak length only — see header comment).
    select distinct
      cw.user_id,
      (cw.completed_at at time zone 'utc')::date as day
    from public.completed_workouts cw
    where cw.completed_at is not null
  ),

  -- =======================================================================
  -- 1) WEEKLY SIGNUP-COHORT RETENTION HEATMAP (W0..W11)
  -- =======================================================================
  weekly_cohort_base as (
    select
      s.user_id,
      (date_trunc('week', s.signup_date::timestamp))::date as cohort_start
    from signups s
  ),
  weekly_cohort_sizes as (
    select cohort_start, count(*)::bigint as cohort_size
    from weekly_cohort_base
    group by cohort_start
  ),
  weekly_cohort_recent as (
    -- Cohorts inside the requested trailing window, newest first, capped so
    -- the payload stays sane regardless of how large p_days is.
    select wcs.cohort_start, wcs.cohort_size
    from weekly_cohort_sizes wcs
    cross join window_bounds wb
    where wcs.cohort_start >= (wb.today - wb.days)
    order by wcs.cohort_start desc
    limit 30
  ),
  weekly_cohort_weeks as (
    select wcr.cohort_start, wcr.cohort_size, gs.week_offset
    from weekly_cohort_recent wcr
    cross join generate_series(0, 11) as gs(week_offset)
  ),
  user_activity_weeks as (
    select
      wcb.cohort_start,
      rad.user_id,
      floor((rad.day - wcb.cohort_start) / 7.0)::int as week_offset
    from real_activity_days rad
    join weekly_cohort_base wcb on wcb.user_id = rad.user_id
    where rad.day >= wcb.cohort_start
  ),
  weekly_active_counts as (
    select cohort_start, week_offset, count(distinct user_id) as active_users
    from user_activity_weeks
    where week_offset between 0 and 11
    group by cohort_start, week_offset
  ),
  weekly_cohort_grid as (
    select
      wcw.cohort_start,
      wcw.cohort_size,
      jsonb_agg(
        case
          -- Period hasn't fully elapsed yet -> null cell, never 0%.
          when (wcw.cohort_start + (wcw.week_offset * 7 + 6)) > nr.d then 'null'::jsonb
          else to_jsonb(round(100.0 * coalesce(wac.active_users, 0) / nullif(wcw.cohort_size, 0), 1))
        end
        order by wcw.week_offset
      ) as period_values
    from weekly_cohort_weeks wcw
    cross join now_ref nr
    left join weekly_active_counts wac
      on wac.cohort_start = wcw.cohort_start and wac.week_offset = wcw.week_offset
    group by wcw.cohort_start, wcw.cohort_size
  ),
  weekly_cohort_json as (
    select jsonb_agg(
      jsonb_build_object(
        'cohort_label', to_char(cohort_start, 'Mon DD'),
        'cohort_start', cohort_start,
        'cohort_size', cohort_size,
        'values', period_values
      )
      order by cohort_start desc
    ) as arr
    from weekly_cohort_grid
  ),

  -- =======================================================================
  -- 2) MONTHLY SIGNUP-COHORT RETENTION HEATMAP (M0..M5)
  -- =======================================================================
  monthly_cohort_base as (
    select
      s.user_id,
      (date_trunc('month', s.signup_date::timestamp))::date as cohort_start
    from signups s
  ),
  monthly_cohort_sizes as (
    select cohort_start, count(*)::bigint as cohort_size
    from monthly_cohort_base
    group by cohort_start
  ),
  monthly_cohort_recent as (
    select mcs.cohort_start, mcs.cohort_size
    from monthly_cohort_sizes mcs
    cross join window_bounds wb
    where mcs.cohort_start >= (wb.today - wb.days)
    order by mcs.cohort_start desc
    limit 12
  ),
  monthly_cohort_months as (
    select mcr.cohort_start, mcr.cohort_size, gs.month_offset
    from monthly_cohort_recent mcr
    cross join generate_series(0, 5) as gs(month_offset)
  ),
  user_activity_months as (
    select
      mcb.cohort_start,
      rad.user_id,
      (
        (date_part('year', rad.day)::int - date_part('year', mcb.cohort_start)::int) * 12
        + (date_part('month', rad.day)::int - date_part('month', mcb.cohort_start)::int)
      ) as month_offset
    from real_activity_days rad
    join monthly_cohort_base mcb on mcb.user_id = rad.user_id
    where rad.day >= mcb.cohort_start
  ),
  monthly_active_counts as (
    select cohort_start, month_offset, count(distinct user_id) as active_users
    from user_activity_months
    where month_offset between 0 and 5
    group by cohort_start, month_offset
  ),
  monthly_cohort_grid as (
    select
      mcm.cohort_start,
      mcm.cohort_size,
      jsonb_agg(
        case
          when ((mcm.cohort_start + make_interval(months => mcm.month_offset + 1))::date - 1) > nr.d
            then 'null'::jsonb
          else to_jsonb(round(100.0 * coalesce(mac.active_users, 0) / nullif(mcm.cohort_size, 0), 1))
        end
        order by mcm.month_offset
      ) as period_values
    from monthly_cohort_months mcm
    cross join now_ref nr
    left join monthly_active_counts mac
      on mac.cohort_start = mcm.cohort_start and mac.month_offset = mcm.month_offset
    group by mcm.cohort_start, mcm.cohort_size
  ),
  monthly_cohort_json as (
    select jsonb_agg(
      jsonb_build_object(
        'cohort_label', to_char(cohort_start, 'Mon YYYY'),
        'cohort_start', cohort_start,
        'cohort_size', cohort_size,
        'values', period_values
      )
      order by cohort_start desc
    ) as arr
    from monthly_cohort_grid
  ),

  -- =======================================================================
  -- 3) CLASSIC Dx RETENTION (D1/D7/D14/D30/D60/D90), current vs prior cohort
  --    window (each p_days wide) so the UI can show a Kpi + delta.
  -- =======================================================================
  classic_defs (dx) as (
    values (1), (7), (14), (30), (60), (90)
  ),
  classic_windows as (
    select
      cd.dx,
      (wb.today - cd.dx - wb.days + 1) as current_start,
      (wb.today - cd.dx) as current_end,
      (wb.today - cd.dx - 2 * wb.days + 1) as prior_start,
      (wb.today - cd.dx - wb.days) as prior_end
    from classic_defs cd
    cross join window_bounds wb
  ),
  classic_membership as (
    -- prior_start..current_end is contiguous (prior_end = current_start - 1)
    -- so one join covers both buckets.
    select
      cw.dx,
      s.user_id,
      s.signup_date,
      case
        when s.signup_date between cw.current_start and cw.current_end then 'current'
        when s.signup_date between cw.prior_start and cw.prior_end then 'prior'
      end as bucket
    from classic_windows cw
    join signups s on s.signup_date between cw.prior_start and cw.current_end
  ),
  classic_current as (
    select
      cm.dx,
      count(*) as cohort_size,
      count(*) filter (
        where exists (
          select 1 from real_activity_days rad
          where rad.user_id = cm.user_id and rad.day = cm.signup_date + cm.dx
        )
      ) as retained
    from classic_membership cm
    where cm.bucket = 'current'
    group by cm.dx
  ),
  classic_prior as (
    select
      cm.dx,
      count(*) as cohort_size,
      count(*) filter (
        where exists (
          select 1 from real_activity_days rad
          where rad.user_id = cm.user_id and rad.day = cm.signup_date + cm.dx
        )
      ) as retained
    from classic_membership cm
    where cm.bucket = 'prior'
    group by cm.dx
  ),
  classic_json as (
    select jsonb_object_agg(
      'd' || cd.dx,
      jsonb_build_object(
        'current_pct',
          case when coalesce(cc.cohort_size, 0) = 0 then null
               else round(100.0 * cc.retained / cc.cohort_size, 1) end,
        'current_cohort_size', coalesce(cc.cohort_size, 0),
        'prior_pct',
          case when coalesce(cp.cohort_size, 0) = 0 then null
               else round(100.0 * cp.retained / cp.cohort_size, 1) end,
        'prior_cohort_size', coalesce(cp.cohort_size, 0)
      )
    ) as obj
    from classic_defs cd
    left join classic_current cc on cc.dx = cd.dx
    left join classic_prior cp on cp.dx = cd.dx
  ),

  -- =======================================================================
  -- 4) RETENTION BY FIRST-WEEK BEHAVIOUR ("aha moment"): bucket by workouts
  --    logged in week 1 (days 0-6 after signup), show W4 (days 28-34)
  --    retention per bucket. Not windowed by p_days — needs the full,
  --    matured user base (signup >= 35 days ago) to have anything to show.
  -- =======================================================================
  week1_counts as (
    select
      s.user_id,
      s.signup_date,
      count(rar.day) as week1_workouts
    from signups s
    cross join window_bounds wb
    left join real_activity_rows rar
      on rar.user_id = s.user_id and rar.day between s.signup_date and s.signup_date + 6
    where s.signup_date <= wb.today - 34
    group by s.user_id, s.signup_date
  ),
  week1_bucket as (
    select
      user_id,
      signup_date,
      case
        when week1_workouts = 0 then '0'
        when week1_workouts = 1 then '1'
        when week1_workouts = 2 then '2'
        else '3+'
      end as bucket
    from week1_counts
  ),
  w4_activity as (
    select
      wb1.bucket,
      wb1.user_id,
      exists (
        select 1 from real_activity_days rad
        where rad.user_id = wb1.user_id
          and rad.day between wb1.signup_date + 28 and wb1.signup_date + 34
      ) as active_w4
    from week1_bucket wb1
  ),
  first_week_agg as (
    select bucket, count(*) as cohort_size, count(*) filter (where active_w4) as retained
    from w4_activity
    group by bucket
  ),
  first_week_json as (
    select jsonb_agg(
      jsonb_build_object(
        'workouts_bucket', b.bucket,
        'cohort_size', coalesce(fwa.cohort_size, 0),
        'w4_retention_pct',
          case when coalesce(fwa.cohort_size, 0) = 0 then null
               else round(100.0 * fwa.retained / fwa.cohort_size, 1) end
      )
      order by array_position(array['0', '1', '2', '3+'], b.bucket)
    ) as arr
    from (values ('0'), ('1'), ('2'), ('3+')) as b(bucket)
    left join first_week_agg fwa on fwa.bucket = b.bucket
  ),

  -- =======================================================================
  -- 5) ROLLING / UNBOUNDED RETENTION CURVE: share of ALL users (regardless
  --    of signup date) still active N weeks after their OWN signup date.
  --    Not windowed by p_days for the same reason as (4).
  -- =======================================================================
  rolling_weeks as (
    select gs as week_offset from generate_series(0, 11) as gs
  ),
  user_signup_week_offsets as (
    select distinct
      s.user_id,
      floor((rad.day - s.signup_date) / 7.0)::int as week_offset
    from real_activity_days rad
    join signups s on s.user_id = rad.user_id
    where rad.day >= s.signup_date
  ),
  rolling_eligible_counts as (
    select rw.week_offset, count(*) as eligible_users
    from rolling_weeks rw
    cross join window_bounds wb
    join signups s on s.signup_date <= wb.today - (rw.week_offset * 7 + 6)
    group by rw.week_offset
  ),
  rolling_active_counts as (
    select week_offset, count(distinct user_id) as active_users
    from user_signup_week_offsets
    where week_offset between 0 and 11
    group by week_offset
  ),
  rolling_json as (
    select jsonb_agg(
      jsonb_build_object(
        'week', rw.week_offset,
        'pct',
          case when coalesce(rec.eligible_users, 0) = 0 then null
               else round(100.0 * coalesce(rac.active_users, 0) / rec.eligible_users, 1) end,
        'cohort_size', coalesce(rec.eligible_users, 0)
      )
      order by rw.week_offset
    ) as arr
    from rolling_weeks rw
    left join rolling_eligible_counts rec on rec.week_offset = rw.week_offset
    left join rolling_active_counts rac on rac.week_offset = rw.week_offset
  ),

  -- =======================================================================
  -- 6) RESURRECTION: users dormant (>=28d since their last qualifying
  --    activity, measured as of the start of the trailing p_days window)
  --    who logged >=1 qualifying activity inside the window.
  -- =======================================================================
  last_active_before_window as (
    select rad.user_id, max(rad.day) as last_active_before
    from real_activity_days rad
    cross join window_bounds wb
    where rad.day < wb.window_start
    group by rad.user_id
  ),
  resurrection_flags as (
    select
      s.user_id,
      (
        lab.last_active_before is not null
        and (wb.window_start - lab.last_active_before) >= 28
      ) as is_dormant
    from signups s
    cross join window_bounds wb
    left join last_active_before_window lab on lab.user_id = s.user_id
  ),
  resurrection_active_in_window as (
    select distinct rad.user_id
    from real_activity_days rad
    cross join window_bounds wb
    where rad.day >= wb.window_start and rad.day <= wb.today
  ),
  resurrection_stats as (
    select
      count(*) filter (where rf.is_dormant) as dormant_users,
      count(*) filter (where rf.is_dormant and raiw.user_id is not null) as resurrected_users
    from resurrection_flags rf
    left join resurrection_active_in_window raiw on raiw.user_id = rf.user_id
  ),

  -- =======================================================================
  -- 7) STREAK SURVIVAL (tag-agnostic — see header comment) + freeze stats.
  -- =======================================================================
  streak_islands as (
    select
      aad.user_id,
      aad.day,
      aad.day - (row_number() over (partition by aad.user_id order by aad.day))::integer as island_key
    from all_activity_days aad
  ),
  streak_runs as (
    select user_id, count(*)::int as length_days, max(day) as last_day
    from streak_islands
    group by user_id, island_key
  ),
  streak_per_user as (
    select
      user_id,
      coalesce(
        max(length_days) filter (where last_day >= (select d from now_ref) - 1),
        0
      ) as current_streak_days,
      max(length_days) as longest_streak_days
    from streak_runs
    group by user_id
  ),
  streak_bucketed as (
    select
      case
        when current_streak_days = 0 then '0'
        when current_streak_days between 1 and 2 then '1-2'
        when current_streak_days between 3 and 6 then '3-6'
        when current_streak_days between 7 and 13 then '7-13'
        when current_streak_days between 14 and 29 then '14-29'
        when current_streak_days between 30 and 59 then '30-59'
        else '60+'
      end as bucket
    from streak_per_user
  ),
  streak_distribution_agg as (
    select bucket, count(*) as cnt from streak_bucketed group by bucket
  ),
  streak_distribution_json as (
    select jsonb_agg(
      jsonb_build_object('bucket', b.bucket, 'count', coalesce(sda.cnt, 0))
      order by array_position(array['0', '1-2', '3-6', '7-13', '14-29', '30-59', '60+'], b.bucket)
    ) as arr
    from (values ('0'), ('1-2'), ('3-6'), ('7-13'), ('14-29'), ('30-59'), ('60+')) as b(bucket)
    left join streak_distribution_agg sda on sda.bucket = b.bucket
  ),
  streak_survival_stats as (
    -- "Survival past N days" = share of users who ever built a streak
    -- (longest_streak_days >= 1) whose longest streak reached at least N
    -- days. longest_streak_days is the best available proxy for "did a
    -- streak survive to day N" — there is no separate streak-started event
    -- log to measure this more directly.
    select
      count(*) filter (where longest_streak_days >= 1) as users_with_streak,
      count(*) filter (where longest_streak_days >= 7) as survived_7,
      count(*) filter (where longest_streak_days >= 14) as survived_14,
      count(*) filter (where longest_streak_days >= 30) as survived_30
    from streak_per_user
  ),
  freeze_stats as (
    -- "How often streak freezes save a streak": consumption_rate_pct is the
    -- share of ALL earned freezes (lifetime ledger) that have been spent;
    -- consumed_in_window is the trailing-p_days count for the Kpi sub-line.
    select
      count(*) as earned_total,
      count(*) filter (where consumed_at is not null) as consumed_total,
      count(*) filter (
        where consumed_at is not null
          and consumed_at >= (timezone('utc', now()) - make_interval(days => wb.days))
      ) as consumed_in_window
    from public.profile_streak_freezes
    cross join window_bounds wb
  ),
  freeze_json as (
    select jsonb_build_object(
      'earned_total', coalesce(fs.earned_total, 0),
      'consumed_total', coalesce(fs.consumed_total, 0),
      'consumed_in_window', coalesce(fs.consumed_in_window, 0),
      'consumption_rate_pct',
        case when coalesce(fs.earned_total, 0) = 0 then null
             else round(100.0 * fs.consumed_total / fs.earned_total, 1) end
    ) as obj
    from freeze_stats fs
  ),

  -- =======================================================================
  -- 8) POWER-USER / ENGAGEMENT-DEPTH BANDS. MAU is trailing 30 days, fixed
  --    (independent of p_days, matching community_growth_metrics' MAU
  --    convention). Bands count qualifying workouts LOGGED in the trailing
  --    7 days per MAU user (not distinct days — a user can log more than
  --    one session a day, which is why "8+" is a reachable band and not a
  --    wasted one).
  -- =======================================================================
  mau_users as (
    select distinct rad.user_id
    from real_activity_days rad
    cross join now_ref nr
    where rad.day >= nr.d - 29 and rad.day <= nr.d
  ),
  mau_count as (
    select count(*) as mau_total from mau_users
  ),
  week_session_counts as (
    select
      mu.user_id,
      count(rar.day) as sessions_7d
    from mau_users mu
    cross join now_ref nr
    left join real_activity_rows rar
      on rar.user_id = mu.user_id and rar.day between nr.d - 6 and nr.d
    group by mu.user_id
  ),
  power_bucketed as (
    select
      case
        when sessions_7d = 0 then '0'
        when sessions_7d = 1 then '1'
        when sessions_7d between 2 and 3 then '2-3'
        when sessions_7d between 4 and 7 then '4-7'
        else '8+'
      end as band
    from week_session_counts
  ),
  power_agg as (
    select band, count(*) as cnt from power_bucketed group by band
  ),
  power_json as (
    select jsonb_agg(
      jsonb_build_object(
        'band', b.band,
        'users', coalesce(pa.cnt, 0),
        'share_pct',
          case when (select mau_total from mau_count) = 0 then null
               else round(100.0 * coalesce(pa.cnt, 0) / (select mau_total from mau_count), 1) end
      )
      order by array_position(array['0', '1', '2-3', '4-7', '8+'], b.band)
    ) as arr
    from (values ('0'), ('1'), ('2-3'), ('4-7'), ('8+')) as b(band)
    left join power_agg pa on pa.band = b.band
  ),

  -- =======================================================================
  -- 9) APP-OPEN RETENTION (secondary signal) — see header comment. Only
  --    computed for the cohort of users who signed up on/after
  --    min(activity_date), so the denominator is never unfairly inflated by
  --    users this table simply never had a chance to see.
  -- =======================================================================
  app_open_history as (
    select min(activity_date) as history_start from public.user_daily_activity
  ),
  app_open_signups as (
    select s.user_id, s.signup_date
    from signups s
    cross join app_open_history h
    where h.history_start is not null and s.signup_date >= h.history_start
  ),
  app_open_activity_days as (
    select distinct user_id, activity_date as day from public.user_daily_activity
  ),
  app_open_defs (dx) as (
    values (1), (7), (30)
  ),
  app_open_cohort as (
    select ad.dx, aos.user_id, aos.signup_date
    from app_open_defs ad
    cross join app_open_signups aos
    cross join now_ref nr
    where aos.signup_date <= nr.d - ad.dx
  ),
  app_open_retained as (
    select
      aoc.dx,
      count(*) as cohort_size,
      count(*) filter (
        where exists (
          select 1 from app_open_activity_days aad
          where aad.user_id = aoc.user_id and aad.day = aoc.signup_date + aoc.dx
        )
      ) as retained
    from app_open_cohort aoc
    group by aoc.dx
  ),
  app_open_json as (
    select jsonb_object_agg(
      'd' || ad.dx,
      jsonb_build_object(
        'pct',
          case when coalesce(aor.cohort_size, 0) = 0 then null
               else round(100.0 * aor.retained / aor.cohort_size, 1) end,
        'cohort_size', coalesce(aor.cohort_size, 0)
      )
    ) as obj
    from app_open_defs ad
    left join app_open_retained aor on aor.dx = ad.dx
  )

  select
    coalesce((select arr from weekly_cohort_json), '[]'::jsonb) as weekly_cohorts,
    coalesce((select arr from monthly_cohort_json), '[]'::jsonb) as monthly_cohorts,
    coalesce((select obj from classic_json), '{}'::jsonb) as classic_retention,
    coalesce((select arr from first_week_json), '[]'::jsonb) as first_week_behavior,
    coalesce((select arr from rolling_json), '[]'::jsonb) as rolling_retention_curve,
    jsonb_build_object(
      'dormant_users', coalesce((select dormant_users from resurrection_stats), 0),
      'resurrected_users', coalesce((select resurrected_users from resurrection_stats), 0),
      'resurrection_rate_pct',
        case when coalesce((select dormant_users from resurrection_stats), 0) = 0 then null
             else round(
               100.0 * (select resurrected_users from resurrection_stats)
                 / (select dormant_users from resurrection_stats),
               1
             ) end
    ) as resurrection,
    coalesce((select arr from streak_distribution_json), '[]'::jsonb) as streak_distribution,
    jsonb_build_object(
      'users_with_streak', coalesce((select users_with_streak from streak_survival_stats), 0),
      'survival_7d_pct',
        case when coalesce((select users_with_streak from streak_survival_stats), 0) = 0 then null
             else round(100.0 * (select survived_7 from streak_survival_stats)
               / (select users_with_streak from streak_survival_stats), 1) end,
      'survival_14d_pct',
        case when coalesce((select users_with_streak from streak_survival_stats), 0) = 0 then null
             else round(100.0 * (select survived_14 from streak_survival_stats)
               / (select users_with_streak from streak_survival_stats), 1) end,
      'survival_30d_pct',
        case when coalesce((select users_with_streak from streak_survival_stats), 0) = 0 then null
             else round(100.0 * (select survived_30 from streak_survival_stats)
               / (select users_with_streak from streak_survival_stats), 1) end
    ) as streak_survival,
    coalesce(
      (select obj from freeze_json),
      jsonb_build_object(
        'earned_total', 0, 'consumed_total', 0, 'consumed_in_window', 0, 'consumption_rate_pct', null
      )
    ) as freeze_stats,
    coalesce((select arr from power_json), '[]'::jsonb) as power_user_bands,
    coalesce((select mau_total from mau_count), 0) as mau_total,
    (select history_start from app_open_history) as app_open_history_start,
    coalesce((select obj from app_open_json), '{}'::jsonb) as app_open_retention,
    (select count(*) from signups) as total_users
  from window_days;
$$;

revoke all on function public.board_retention_metrics(int) from public;
grant execute on function public.board_retention_metrics(int) to service_role;

comment on function public.board_retention_metrics(int) is
  'Retention & cohorts for the admin data board: weekly (W0-11) and monthly (M0-5) signup-cohort retention heatmaps, classic D1/D7/D14/D30/D60/D90 retention (current vs prior p_days-wide cohort window), first-week-behaviour split with W4 retention, an unbounded per-signup-week retention decay curve, resurrection (>=28d dormant reactivated in-window), streak length distribution + survival past 7/14/30 days, streak-freeze consumption, and MAU engagement-depth bands. Primary signal is completed_workouts (real workouts only, tag-excluding rest_day/admin_streak_restore/streak_freeze); streak length is tag-agnostic by design (see 211_streak_freeze.sql). app_open_retention is a secondary signal from user_daily_activity (212), labelled with app_open_history_start because that table has no history before it was deployed. p_days is clamped 1-365; MAU/power-user bands are always trailing 30/7 days regardless of p_days.';
