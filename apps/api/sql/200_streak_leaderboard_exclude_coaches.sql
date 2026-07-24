-- B21: exclude coach accounts from the client streak leaderboard.
-- A coach with logged workouts was ranking alongside their clients. Coaches are
-- linked to an app profile via coaching_coaches.profile_id, so drop any ranked
-- row whose user_id is a linked coach *before* the rank is assigned, keeping the
-- displayed ranks contiguous. Otherwise identical to migration 106.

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
    where not exists (
      select 1
      from public.coaching_coaches cc
      where cc.profile_id = u.user_id
    )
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
  'Workout-streak leaderboard; excludes linked coach accounts (B21); streak days use each profile timezone when set.';
