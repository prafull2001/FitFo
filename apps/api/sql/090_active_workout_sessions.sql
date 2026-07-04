-- Track in-progress workouts for the live leaderboard (heartbeat from mobile).

create table if not exists public.active_workout_sessions (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  title text not null,
  started_at timestamptz not null,
  is_paused boolean not null default false,
  exercise_count integer not null default 0,
  completed_set_count integer not null default 0,
  total_set_count integer not null default 0,
  last_seen_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists active_workout_sessions_last_seen_idx
  on public.active_workout_sessions (last_seen_at desc);

drop trigger if exists active_workout_sessions_set_updated_at on public.active_workout_sessions;
create trigger active_workout_sessions_set_updated_at
before update on public.active_workout_sessions
for each row
execute function public.set_workout_records_updated_at();

alter table public.active_workout_sessions enable row level security;

-- Extend streak leaderboard with live-workout indicator.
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
  is_live boolean
)
language sql
stable
as $$
  with workout_days as (
    select distinct
      cw.user_id,
      (cw.completed_at at time zone 'utc')::date as day
    from public.completed_workouts cw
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
          where r.last_day >= (now() at time zone 'utc')::date - 1
        ),
        0
      ) as current_streak_days,
      max(r.length_days) as longest_streak_days
    from runs r
    group by r.user_id
  ),
  totals as (
    select cw.user_id, count(*)::integer as total_workouts
    from public.completed_workouts cw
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
          t.total_workouts desc,
          u.user_id asc
      ) as rank,
      u.user_id,
      p.username,
      p.full_name,
      p.avatar_url,
      u.current_streak_days,
      u.longest_streak_days,
      t.total_workouts,
      lw.last_workout_id,
      lw.last_workout_title,
      lw.last_workout_completed_at,
      lw.last_workout_exercise_count
    from per_user u
    join totals t on t.user_id = u.user_id
    join public.profiles p on p.id = u.user_id
    left join last_workouts lw on lw.user_id = u.user_id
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
    exists (
      select 1
      from public.active_workout_sessions aws
      where aws.user_id = r.user_id
        and aws.last_seen_at >= timezone('utc', now()) - interval '20 minutes'
    ) as is_live
  from ranked r
  where r.rank <= greatest(p_limit, 1)
    or r.user_id = p_user_id
  order by r.rank asc;
$$;

create or replace function public.live_workout_leaderboard(
  p_user_id uuid,
  p_limit integer default 50,
  p_stale_minutes integer default 20
)
returns table (
  rank bigint,
  user_id uuid,
  username text,
  full_name text,
  avatar_url text,
  workout_title text,
  started_at timestamptz,
  is_paused boolean,
  exercise_count integer,
  completed_set_count integer,
  total_set_count integer,
  elapsed_seconds integer,
  is_current_user boolean
)
language sql
stable
as $$
  with live as (
    select
      aws.user_id,
      aws.title as workout_title,
      aws.started_at,
      aws.is_paused,
      aws.exercise_count,
      aws.completed_set_count,
      aws.total_set_count,
      greatest(
        0,
        floor(extract(epoch from (timezone('utc', now()) - aws.started_at)))
      )::integer as elapsed_seconds
    from public.active_workout_sessions aws
    where aws.last_seen_at >= timezone('utc', now()) - make_interval(mins => p_stale_minutes)
  ),
  ranked as (
    select
      row_number() over (
        order by l.started_at asc, l.user_id asc
      ) as rank,
      l.user_id,
      p.username,
      p.full_name,
      p.avatar_url,
      l.workout_title,
      l.started_at,
      l.is_paused,
      l.exercise_count,
      l.completed_set_count,
      l.total_set_count,
      l.elapsed_seconds
    from live l
    join public.profiles p on p.id = l.user_id
  )
  select
    r.rank,
    r.user_id,
    r.username,
    r.full_name,
    r.avatar_url,
    r.workout_title,
    r.started_at,
    r.is_paused,
    r.exercise_count,
    r.completed_set_count,
    r.total_set_count,
    r.elapsed_seconds,
    r.user_id = p_user_id as is_current_user
  from ranked r
  where r.rank <= greatest(p_limit, 1)
    or r.user_id = p_user_id
  order by r.rank asc;
$$;

revoke all on function public.streak_leaderboard(uuid, integer) from public;
grant execute on function public.streak_leaderboard(uuid, integer) to service_role;

revoke all on function public.live_workout_leaderboard(uuid, integer, integer) from public;
grant execute on function public.live_workout_leaderboard(uuid, integer, integer) to service_role;

comment on table public.active_workout_sessions is
  'Heartbeat rows for athletes mid-workout; stale rows are ignored by live_workout_leaderboard.';

comment on function public.live_workout_leaderboard(uuid, integer, integer) is
  'Live workout board: athletes with a fresh active_workout_sessions heartbeat, ranked by longest active session.';
