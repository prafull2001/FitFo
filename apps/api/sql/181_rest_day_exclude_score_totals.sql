-- Exclude rest_day / admin_streak_restore rows from FitFo Score workout_days
-- and streak leaderboard total_workouts. Streak day islands still count them.

-- ---------------------------------------------------------------------------
-- fitfo_score_weeks (single-user; latest body from 115 + exclusion)
-- ---------------------------------------------------------------------------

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
      and not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore')
      )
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

-- ---------------------------------------------------------------------------
-- fitfo_score_weeks_for_users (batch; latest body from 162 + exclusion)
-- ---------------------------------------------------------------------------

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
      and not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore')
      )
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

-- ---------------------------------------------------------------------------
-- streak_leaderboard (latest body from 106; filter totals only)
-- ---------------------------------------------------------------------------

drop function if exists public.streak_leaderboard(uuid, integer);

create or replace function public.streak_leaderboard(
  p_user_id uuid,
  p_limit integer default 50
)
returns table (
  rank bigint,
  user_id uuid,
  username text,
  full_name text,
  avatar_url text,
  current_streak_days integer,
  longest_streak_days integer,
  total_workouts integer,
  is_current_user boolean,
  last_workout_id uuid,
  last_workout_title text,
  last_workout_completed_at timestamptz,
  last_workout_exercise_count integer,
  total_participants bigint
)
language sql
stable
as $$
  with workout_days as (
    select distinct
      cw.user_id,
      (
        cw.completed_at at time zone coalesce(nullif(btrim(p.timezone), ''), 'UTC')
      )::date as day
    from public.completed_workouts cw
    join public.profiles p on p.id = cw.user_id
    where cw.completed_at is not null
  ),
  islands as (
    select
      wd.user_id,
      wd.day,
      wd.day - (row_number() over (
        partition by wd.user_id order by wd.day
      ))::integer as island_key
    from workout_days wd
  ),
  runs as (
    select
      i.user_id,
      count(*)::integer as length_days,
      max(i.day) as last_day
    from islands i
    group by i.user_id, i.island_key
  ),
  per_user as (
    select
      r.user_id,
      coalesce(
        max(r.length_days) filter (
          where r.last_day >= (
            (now() at time zone coalesce(nullif(btrim(p.timezone), ''), 'UTC'))::date
            - 1
          )
        ),
        0
      ) as current_streak_days,
      max(r.length_days) as longest_streak_days
    from runs r
    join public.profiles p on p.id = r.user_id
    group by r.user_id
  ),
  totals as (
    select cw.user_id, count(*)::integer as total_workouts
    from public.completed_workouts cw
    where not (
      coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore']
      or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore')
    )
    group by cw.user_id
  ),
  last_workouts as (
    select distinct on (cw.user_id)
      cw.user_id,
      cw.id as last_workout_id,
      cw.title as last_workout_title,
      cw.completed_at as last_workout_completed_at,
      coalesce(jsonb_array_length(cw.exercises), 0)::integer as last_workout_exercise_count
    from public.completed_workouts cw
    where cw.completed_at is not null
    order by cw.user_id, cw.completed_at desc
  ),
  ranked as (
    select
      row_number() over (
        order by
          u.current_streak_days desc,
          u.longest_streak_days desc,
          coalesce(t.total_workouts, 0) desc,
          u.user_id asc
      ) as rank,
      u.user_id,
      p.username,
      p.full_name,
      p.avatar_url,
      u.current_streak_days,
      u.longest_streak_days,
      coalesce(t.total_workouts, 0) as total_workouts,
      lw.last_workout_id,
      lw.last_workout_title,
      lw.last_workout_completed_at,
      lw.last_workout_exercise_count
    from per_user u
    left join totals t on t.user_id = u.user_id
    join public.profiles p on p.id = u.user_id
    left join last_workouts lw on lw.user_id = u.user_id
  ),
  participant_count as (
    select count(*)::bigint as total_participants from ranked
  )
  select
    r.rank,
    r.user_id,
    r.username,
    r.full_name,
    r.avatar_url,
    r.current_streak_days,
    r.longest_streak_days,
    r.total_workouts,
    r.user_id = p_user_id as is_current_user,
    r.last_workout_id,
    r.last_workout_title,
    r.last_workout_completed_at,
    r.last_workout_exercise_count,
    pc.total_participants
  from ranked r
  cross join participant_count pc
  where r.rank <= greatest(p_limit, 1)
    or r.user_id = p_user_id
  order by r.rank asc;
$$;

revoke all on function public.streak_leaderboard(uuid, integer) from public;
grant execute on function public.streak_leaderboard(uuid, integer) to service_role;

comment on function public.streak_leaderboard(uuid, integer) is
  'Workout-streak leaderboard; streak days use each profile timezone when set.';
