-- Social leaderboard: rank every user by their current workout streak.
-- A streak is consecutive UTC days with at least one completed workout,
-- still alive if the last workout was today or yesterday (mirrors the
-- mobile getStreakDays logic in apps/mobile/src/lib/stats.ts).

-- 087 previously shipped a lift_leaderboard function; drop it if it exists
-- so re-running this migration leaves only the streak version.
drop function if exists public.lift_leaderboard(uuid, text, integer);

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
  is_current_user boolean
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
  -- Gaps-and-islands: consecutive days share the same (day - row_number) key.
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
      t.total_workouts
    from per_user u
    join totals t on t.user_id = u.user_id
    join public.profiles p on p.id = u.user_id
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
    r.user_id = p_user_id as is_current_user
  from ranked r
  where r.rank <= greatest(p_limit, 1)
    or r.user_id = p_user_id
  order by r.rank asc;
$$;

revoke all on function public.streak_leaderboard(uuid, integer) from public;
grant execute on function public.streak_leaderboard(uuid, integer) to service_role;

comment on function public.streak_leaderboard(uuid, integer) is
  'Workout-streak leaderboard: consecutive UTC days with a completed workout (alive through yesterday), top N plus the caller''s own row.';
