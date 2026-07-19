-- Rank live athletes by workout completion (closest to finishing first).

drop function if exists public.live_workout_leaderboard(uuid, integer, integer);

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
  current_exercise_name text,
  current_set_number integer,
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
      aws.current_exercise_name,
      aws.current_set_number,
      greatest(
        0,
        floor(
          extract(epoch from (timezone('utc', now()) - aws.started_at))
          - coalesce(aws.paused_seconds, 0)
        )
      )::integer as elapsed_seconds
    from public.active_workout_sessions aws
    join public.profiles p on p.id = aws.user_id
    where aws.last_seen_at >= timezone('utc', now()) - make_interval(mins => p_stale_minutes)
      and aws.started_at >= timezone('utc', now()) - interval '8 hours'
      and coalesce(p.show_on_live_leaderboard, true) = true
  ),
  ranked as (
    select
      row_number() over (
        order by
          case
            when coalesce(l.total_set_count, 0) > 0 then
              l.completed_set_count::double precision / l.total_set_count::double precision
            else -1
          end desc,
          l.completed_set_count desc,
          (coalesce(l.total_set_count, 0) - coalesce(l.completed_set_count, 0)) asc,
          l.elapsed_seconds asc,
          l.user_id asc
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
      l.elapsed_seconds,
      l.current_exercise_name,
      l.current_set_number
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
    r.current_exercise_name,
    r.current_set_number,
    r.user_id = p_user_id as is_current_user
  from ranked r
  where r.rank <= greatest(p_limit, 1)
    or (
      r.user_id = p_user_id
      and exists (
        select 1
        from public.profiles viewer
        where viewer.id = p_user_id
          and coalesce(viewer.show_on_live_leaderboard, true) = true
      )
    )
  order by r.rank asc;
$$;

revoke all on function public.live_workout_leaderboard(uuid, integer, integer) from public;
grant execute on function public.live_workout_leaderboard(uuid, integer, integer) to service_role;

comment on function public.live_workout_leaderboard(uuid, integer, integer) is
  'Live mid-workout athletes ranked by completion (closest to finishing first).';
