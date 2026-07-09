-- FitFo Score: per-week training aggregates for one user.
--
-- The score itself (points, multipliers) is computed in Python
-- (app/services/fitfo_score.py) so the rules stay unit-testable; this RPC only
-- returns cheap weekly facts. Weeks are Monday-start, bucketed in the user's
-- profile timezone (fallback UTC) to match streak_leaderboard.
--
-- Returned per active week:
--   week_start   Monday of the ISO week (date, user-local)
--   workout_days distinct days with a completed workout
--   effort_days  distinct workout days where real numbers were logged
--                (lift_set_logs row with weight or reps)
--   body_logs    body weight + waist entries recorded that week

drop function if exists public.fitfo_score_weeks(uuid);

create or replace function public.fitfo_score_weeks(
  p_user_id uuid
)
returns table (
  week_start date,
  workout_days integer,
  effort_days integer,
  body_logs integer
)
language sql
stable
as $$
  with tz as (
    select coalesce(nullif(btrim(p.timezone), ''), 'UTC') as name
    from public.profiles p
    where p.id = p_user_id
  ),
  workout_days as (
    select distinct
      (cw.completed_at at time zone (select name from tz))::date as day
    from public.completed_workouts cw
    where cw.user_id = p_user_id
      and cw.completed_at is not null
  ),
  effort_days as (
    select distinct
      (l.recorded_at at time zone (select name from tz))::date as day
    from public.lift_set_logs l
    where l.user_id = p_user_id
      and l.recorded_at is not null
      and (l.weight_lbs is not null or l.reps is not null)
  ),
  body_log_days as (
    select (e.recorded_at at time zone (select name from tz))::date as day
    from public.body_weight_entries e
    where e.user_id = p_user_id and e.recorded_at is not null
    union all
    select (w.recorded_at at time zone (select name from tz))::date as day
    from public.body_waist_entries w
    where w.user_id = p_user_id and w.recorded_at is not null
  ),
  weekly_workouts as (
    select
      date_trunc('week', wd.day)::date as week_start,
      count(*)::integer as workout_days,
      count(*) filter (where ed.day is not null)::integer as effort_days
    from workout_days wd
    left join effort_days ed on ed.day = wd.day
    group by 1
  ),
  weekly_body_logs as (
    select
      date_trunc('week', bd.day)::date as week_start,
      count(*)::integer as body_logs
    from body_log_days bd
    group by 1
  )
  select
    coalesce(ww.week_start, wb.week_start) as week_start,
    coalesce(ww.workout_days, 0) as workout_days,
    coalesce(ww.effort_days, 0) as effort_days,
    coalesce(wb.body_logs, 0) as body_logs
  from weekly_workouts ww
  full outer join weekly_body_logs wb on wb.week_start = ww.week_start
  order by 1 asc;
$$;

revoke all on function public.fitfo_score_weeks(uuid) from public;
grant execute on function public.fitfo_score_weeks(uuid) to service_role;

comment on function public.fitfo_score_weeks(uuid) is
  'Per-week workout/effort/body-log aggregates for FitFo Score (Monday weeks, profile timezone).';
