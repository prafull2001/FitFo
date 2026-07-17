-- Batch weekly facts for FitFo Score leaderboard ranking.
-- Same week buckets as fitfo_score_weeks(uuid); returns one row per user/week.

drop function if exists public.fitfo_score_weeks_for_users(uuid[]);

create or replace function public.fitfo_score_weeks_for_users(
  p_user_ids uuid[]
)
returns table (
  user_id uuid,
  week_start date,
  workout_days integer,
  effort_days integer,
  body_logs integer
)
language sql
stable
as $$
  with users as (
    select distinct unnest(p_user_ids) as user_id
  ),
  tz as (
    select
      u.user_id,
      case
        when nullif(btrim(p.timezone), '') is null then 'UTC'
        when exists (
          select 1
          from pg_timezone_names n
          where n.name = btrim(p.timezone)
        ) then btrim(p.timezone)
        else 'UTC'
      end as name
    from users u
    left join public.profiles p on p.id = u.user_id
  ),
  workout_days as (
    select
      cw.user_id,
      (cw.completed_at at time zone t.name)::date as day
    from public.completed_workouts cw
    join tz t on t.user_id = cw.user_id
    where cw.completed_at is not null
    group by cw.user_id, (cw.completed_at at time zone t.name)::date
  ),
  effort_days as (
    select
      l.user_id,
      (l.recorded_at at time zone t.name)::date as day
    from public.lift_set_logs l
    join tz t on t.user_id = l.user_id
    where l.recorded_at is not null
      and (l.weight_lbs is not null or l.reps is not null)
    group by l.user_id, (l.recorded_at at time zone t.name)::date
  ),
  body_log_days as (
    select
      e.user_id,
      (e.recorded_at at time zone t.name)::date as day
    from public.body_weight_entries e
    join tz t on t.user_id = e.user_id
    where e.recorded_at is not null
    union all
    select
      w.user_id,
      (w.recorded_at at time zone t.name)::date as day
    from public.body_waist_entries w
    join tz t on t.user_id = w.user_id
    where w.recorded_at is not null
  ),
  weekly_workouts as (
    select
      wd.user_id,
      date_trunc('week', wd.day)::date as week_start,
      count(*)::integer as workout_days,
      count(*) filter (where ed.day is not null)::integer as effort_days
    from workout_days wd
    left join effort_days ed
      on ed.user_id = wd.user_id and ed.day = wd.day
    group by wd.user_id, 2
  ),
  weekly_body_logs as (
    select
      bd.user_id,
      date_trunc('week', bd.day)::date as week_start,
      count(*)::integer as body_logs
    from body_log_days bd
    group by bd.user_id, 2
  )
  select
    coalesce(ww.user_id, wb.user_id) as user_id,
    coalesce(ww.week_start, wb.week_start) as week_start,
    coalesce(ww.workout_days, 0) as workout_days,
    coalesce(ww.effort_days, 0) as effort_days,
    coalesce(wb.body_logs, 0) as body_logs
  from weekly_workouts ww
  full outer join weekly_body_logs wb
    on wb.user_id = ww.user_id and wb.week_start = ww.week_start
  order by 1, 2;
$$;

revoke all on function public.fitfo_score_weeks_for_users(uuid[]) from public;
grant execute on function public.fitfo_score_weeks_for_users(uuid[]) to service_role;

comment on function public.fitfo_score_weeks_for_users(uuid[]) is
  'Per-user weekly workout/effort/body-log aggregates for FitFo Score batch ranking.';
