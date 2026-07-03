-- Social leaderboard: rank every user by their strongest logged set.
-- Strength score is an Epley estimated 1RM (weight * (1 + reps/30)) with reps
-- capped at 12 so high-rep endurance sets don't dwarf true heavy singles.

create or replace function public.lift_leaderboard(
  p_user_id uuid,
  p_exercise_query text default null,
  p_limit integer default 50
)
returns table (
  rank bigint,
  user_id uuid,
  username text,
  full_name text,
  avatar_url text,
  exercise_name text,
  weight_lbs numeric,
  reps integer,
  estimated_one_rm_lbs numeric,
  recorded_at timestamptz,
  is_current_user boolean
)
language sql
stable
as $$
  with best_sets as (
    select distinct on (l.user_id)
      l.user_id,
      l.exercise_name,
      l.weight_lbs,
      l.reps,
      round(
        l.weight_lbs * (1 + least(coalesce(l.reps, 1), 12) / 30.0),
        1
      ) as estimated_one_rm_lbs,
      l.recorded_at
    from public.lift_set_logs l
    where l.weight_lbs is not null
      and l.weight_lbs > 0
      and (
        p_exercise_query is null
        or l.exercise_key like '%' || lower(trim(p_exercise_query)) || '%'
      )
    order by
      l.user_id,
      l.weight_lbs * (1 + least(coalesce(l.reps, 1), 12) / 30.0) desc,
      l.recorded_at desc
  ),
  ranked as (
    select
      row_number() over (
        order by b.estimated_one_rm_lbs desc, b.recorded_at asc
      ) as rank,
      b.user_id,
      p.username,
      p.full_name,
      p.avatar_url,
      b.exercise_name,
      b.weight_lbs,
      b.reps,
      b.estimated_one_rm_lbs,
      b.recorded_at
    from best_sets b
    join public.profiles p on p.id = b.user_id
  )
  select
    r.rank,
    r.user_id,
    r.username,
    r.full_name,
    r.avatar_url,
    r.exercise_name,
    r.weight_lbs,
    r.reps,
    r.estimated_one_rm_lbs,
    r.recorded_at,
    r.user_id = p_user_id as is_current_user
  from ranked r
  where r.rank <= greatest(p_limit, 1)
    or r.user_id = p_user_id
  order by r.rank asc;
$$;

revoke all on function public.lift_leaderboard(uuid, text, integer) from public;
grant execute on function public.lift_leaderboard(uuid, text, integer) to service_role;

comment on function public.lift_leaderboard(uuid, text, integer) is
  'Global strength leaderboard: each user''s best estimated 1RM set (optionally filtered by exercise_key substring), top N plus the caller''s own row.';
