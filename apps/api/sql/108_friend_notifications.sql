-- Friend push notifications: idempotent send log + overtake detection.

-- One row per push we sent (or claimed) so concurrent workers / heartbeat
-- races never double-send. dedupe_key scopes the uniqueness per event:
--   friend-live   -> the session's started_at ISO string
--   friend-passed -> the UTC date of the overtake (max one per pair per day)
create table if not exists public.friend_notification_log (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.profiles (id) on delete cascade,
  friend_user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  dedupe_key text not null,
  sent_at timestamptz not null default timezone('utc', now()),
  constraint friend_notification_log_dedupe_key
    unique (recipient_user_id, friend_user_id, kind, dedupe_key)
);

create index if not exists friend_notification_log_friend_kind_idx
  on public.friend_notification_log (friend_user_id, kind, sent_at desc);

alter table public.friend_notification_log enable row level security;

comment on table public.friend_notification_log is
  'Idempotent log of friend-activity pushes (live / passed); unique dedupe key prevents double-sends.';


-- Followers of p_user_id who were just overtaken on the streak leaderboard by
-- p_user_id's latest completed workout. "Before" state excludes the actor's
-- workouts from their local today, so only a genuine rank flip qualifies.
-- Streak-day bucketing mirrors public.streak_leaderboard (profile timezone,
-- fallback UTC); ties break by user_id asc exactly like the leaderboard.
create or replace function public.friend_streak_overtakes(p_user_id uuid)
returns table (
  recipient_user_id uuid,
  actor_streak_days integer
)
language sql
stable
as $$
  with followers as (
    select uf.user_id as recipient_id
    from public.user_friends uf
    where uf.friend_user_id = p_user_id
  ),
  relevant as (
    select recipient_id as user_id from followers
    union
    select p_user_id
  ),
  tz as (
    select
      p.id as user_id,
      coalesce(nullif(btrim(p.timezone), ''), 'UTC') as tzname
    from public.profiles p
    where p.id in (select user_id from relevant)
  ),
  workout_days as (
    select distinct
      cw.user_id,
      (cw.completed_at at time zone t.tzname)::date as day
    from public.completed_workouts cw
    join tz t on t.user_id = cw.user_id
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
          where r.last_day >= ((now() at time zone t.tzname)::date - 1)
        ),
        0
      ) as current_streak_days,
      coalesce(max(r.length_days), 0) as longest_streak_days
    from runs r
    join tz t on t.user_id = r.user_id
    group by r.user_id, t.tzname
  ),
  totals as (
    select cw.user_id, count(*)::integer as total_workouts
    from public.completed_workouts cw
    where cw.user_id in (select user_id from relevant)
    group by cw.user_id
  ),
  stats as (
    select
      rel.user_id,
      coalesce(pu.current_streak_days, 0) as current_streak_days,
      coalesce(pu.longest_streak_days, 0) as longest_streak_days,
      coalesce(tt.total_workouts, 0) as total_workouts
    from relevant rel
    left join per_user pu on pu.user_id = rel.user_id
    left join totals tt on tt.user_id = rel.user_id
  ),
  actor_today as (
    select (now() at time zone t.tzname)::date as day
    from tz t
    where t.user_id = p_user_id
  ),
  actor_prev_runs as (
    select count(*)::integer as length_days, max(day) as last_day
    from (
      select
        wd.day,
        wd.day - (row_number() over (order by wd.day))::integer as island_key
      from workout_days wd
      where wd.user_id = p_user_id
        and wd.day < (select day from actor_today)
    ) prev
    group by prev.island_key
  ),
  actor_before as (
    select
      coalesce(
        (
          select max(pr.length_days)
          from actor_prev_runs pr
          where pr.last_day >= (select day from actor_today) - 1
        ),
        0
      ) as current_streak_days,
      coalesce((select max(pr.length_days) from actor_prev_runs pr), 0)
        as longest_streak_days,
      greatest(
        coalesce(
          (select s.total_workouts from stats s where s.user_id = p_user_id),
          1
        ) - 1,
        0
      ) as total_workouts
  ),
  actor_after as (
    select s.current_streak_days, s.longest_streak_days, s.total_workouts
    from stats s
    where s.user_id = p_user_id
  )
  select
    f.recipient_id as recipient_user_id,
    a.current_streak_days as actor_streak_days
  from followers f
  join stats r on r.user_id = f.recipient_id
  cross join actor_after a
  cross join actor_before b
  where f.recipient_id <> p_user_id
    and (
      (a.current_streak_days, a.longest_streak_days, a.total_workouts)
        > (r.current_streak_days, r.longest_streak_days, r.total_workouts)
      or (
        (a.current_streak_days, a.longest_streak_days, a.total_workouts)
          = (r.current_streak_days, r.longest_streak_days, r.total_workouts)
        and p_user_id < f.recipient_id
      )
    )
    and not (
      (b.current_streak_days, b.longest_streak_days, b.total_workouts)
        > (r.current_streak_days, r.longest_streak_days, r.total_workouts)
      or (
        (b.current_streak_days, b.longest_streak_days, b.total_workouts)
          = (r.current_streak_days, r.longest_streak_days, r.total_workouts)
        and p_user_id < f.recipient_id
      )
    );
$$;

revoke all on function public.friend_streak_overtakes(uuid) from public;
grant execute on function public.friend_streak_overtakes(uuid) to service_role;

comment on function public.friend_streak_overtakes(uuid) is
  'Followers of p_user_id whose streak-leaderboard position was just overtaken by their latest workout.';
