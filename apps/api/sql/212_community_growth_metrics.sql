-- Re-instrument the free community feed as a growth surface, not just a
-- paid-coaching conversion funnel.
--
-- 152_free_community.sql's `community_funnel_events` only tracks the
-- fab_impression -> ... -> converted funnel, and nothing in the codebase
-- reads it. Meanwhile there is no DAU/MAU anywhere. The five metrics that
-- actually describe a healthy feed are:
--   1) post -> first-reaction latency (median + p90)
--   2) % of posts receiving >= 1 reaction within 1 hour
--   3) reactions given per active user per week
--   4) feed opens per day
--   5) DAU / MAU
--
-- (1) and (2) are already derivable from community_posts.created_at vs
-- min(community_reactions.created_at) grouped by post_id — no new writes
-- needed. (3) is derivable from community_reactions plus a definition of
-- "active user" (see the function body). (4) and (5) are NOT derivable
-- retroactively: `user_app_activity` (194_user_app_activity.sql) is a
-- current-state snapshot — one row per user, overwritten in place on every
-- touch — so it can only ever answer "when did we last see this user", never
-- "how many distinct users were active on day X". `user_daily_activity`
-- below is the day-bucketed log that makes that queryable, starting from
-- whenever this migration ships (feed-opens-per-day similarly wants
-- mobile-side event tracking; see communityGrowthAnalytics.ts).
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) user_daily_activity — one row per (user, UTC day) they touched the app.
--    Exists purely because user_app_activity cannot answer day-granular
--    DAU/MAU questions: it holds only the latest app_version/platform seen,
--    upserted in place, with no history. This table is the history.
-- ---------------------------------------------------------------------------
create table if not exists public.user_daily_activity (
  user_id       uuid not null references public.profiles(id) on delete cascade,
  activity_date date not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (user_id, activity_date)
);

-- Daily/rolling-window count scans (DAU for a day, MAU over 30 days).
create index if not exists user_daily_activity_date_idx
  on public.user_daily_activity (activity_date);

alter table public.user_daily_activity enable row level security;
alter table public.user_daily_activity force row level security;
revoke all on public.user_daily_activity from anon, authenticated;

comment on table public.user_daily_activity is
  'Day-bucketed activity log for DAU/MAU. user_app_activity is a current-state snapshot (one row per user, overwritten in place) and cannot answer "how many distinct users were active on day X" retroactively; this table exists purely to make that time series queryable going forward. Written by app.services.user_app_activity alongside its existing ~15-minute-throttled snapshot upsert.';
comment on column public.user_daily_activity.activity_date is
  'UTC calendar date the user was seen. Timezone-correct (per-user-local-day) bucketing is a future refinement; the DAU/MAU ratio this feeds is stable under a single consistent bucketing choice, so UTC-for-everyone is good enough today.';
comment on column public.user_daily_activity.first_seen_at is
  'First touch that day. Not updated on subsequent throttled writes the same day.';

-- ---------------------------------------------------------------------------
-- 2) community_growth_metrics(p_days) — single-row read for the admin
--    dashboard. Every aggregate is coalesced/nullif-guarded so this never
--    throws on an empty database (no posts, no reactions, no daily-activity
--    rows yet).
-- ---------------------------------------------------------------------------
create or replace function public.community_growth_metrics(p_days int default 30)
returns table (
  posts_total                    bigint,
  posts_with_reaction_1h         bigint,
  pct_posts_reacted_1h           numeric,
  median_first_reaction_seconds  numeric,
  p90_first_reaction_seconds     numeric,
  reactions_total                bigint,
  reacting_users                 bigint,
  reactions_per_active_user_week numeric,
  dau                            bigint,
  mau                            bigint,
  dau_mau_ratio                  numeric
)
language sql
stable
as $$
  with window_days as (
    -- Clamp like admin_app_version_breakdown does: 1-365 days, default 30.
    select greatest(1, least(coalesce(p_days, 30), 365))::int as days
  ),
  posts as (
    select p.id, p.created_at
    from public.community_posts p, window_days w
    where p.created_at >= timezone('utc', now()) - make_interval(days => w.days)
      and p.status <> 'removed'
  ),
  first_reactions as (
    -- Metric 1/2 source: first reaction timestamp per post, no new writes.
    select r.post_id, min(r.created_at) as first_reaction_at
    from public.community_reactions r
    join posts p on p.id = r.post_id
    group by r.post_id
  ),
  post_latency as (
    select
      p.id,
      extract(epoch from (fr.first_reaction_at - p.created_at))::numeric as latency_seconds,
      (
        fr.first_reaction_at is not null
        and fr.first_reaction_at <= p.created_at + interval '1 hour'
      ) as reacted_within_1h
    from posts p
    left join first_reactions fr on fr.post_id = p.id
  ),
  reactions_in_window as (
    select r.profile_id, r.created_at
    from public.community_reactions r, window_days w
    where r.created_at >= timezone('utc', now()) - make_interval(days => w.days)
  ),
  reaction_stats as (
    -- Metric 3's "active user" = a member who gave >= 1 reaction in the
    -- window. community_funnel_events and community_reactions are the only
    -- retroactively-available signals; user_daily_activity only starts
    -- counting from when this migration ships, so it can't anchor a metric
    -- that needs to work on day one.
    select
      count(*)::bigint as reactions_total,
      count(distinct profile_id)::bigint as reacting_users
    from reactions_in_window
  ),
  latest_day as (
    select max(activity_date) as d from public.user_daily_activity
  ),
  dau_count as (
    -- Metric 5: DAU is distinct users touching the app on the most recent
    -- day we have data for (not "today", so a stale/empty table reads as
    -- zero rather than a misleading dip).
    select count(distinct a.user_id)::bigint as dau
    from public.user_daily_activity a, latest_day ld
    where ld.d is not null
      and a.activity_date = ld.d
  ),
  mau_count as (
    -- MAU is always the trailing 30 days, independent of p_days.
    select count(distinct user_id)::bigint as mau
    from public.user_daily_activity
    where activity_date >= (timezone('utc', now())::date - interval '30 days')
  )
  select
    coalesce((select count(*) from posts), 0)::bigint as posts_total,
    coalesce((select count(*) from post_latency where reacted_within_1h), 0)::bigint
      as posts_with_reaction_1h,
    round(
      100.0 * coalesce((select count(*) from post_latency where reacted_within_1h), 0)
        / nullif((select count(*) from posts), 0),
      1
    ) as pct_posts_reacted_1h,
    (
      select percentile_cont(0.5) within group (order by latency_seconds)
      from post_latency
      where latency_seconds is not null
    ) as median_first_reaction_seconds,
    (
      select percentile_cont(0.9) within group (order by latency_seconds)
      from post_latency
      where latency_seconds is not null
    ) as p90_first_reaction_seconds,
    coalesce((select reactions_total from reaction_stats), 0)::bigint as reactions_total,
    coalesce((select reacting_users from reaction_stats), 0)::bigint as reacting_users,
    round(
      (
        coalesce((select reactions_total from reaction_stats), 0)::numeric
        / nullif((select reacting_users from reaction_stats), 0)
      )
      / nullif((select days from window_days), 0)
      * 7.0,
      2
    ) as reactions_per_active_user_week,
    coalesce((select dau from dau_count), 0)::bigint as dau,
    coalesce((select mau from mau_count), 0)::bigint as mau,
    round(
      coalesce((select dau from dau_count), 0)::numeric
        / nullif((select mau from mau_count), 0),
      3
    ) as dau_mau_ratio
  from window_days;
$$;

comment on function public.community_growth_metrics(int) is
  'Feed growth metrics for the admin dashboard: reaction latency (1/2), reactions per reacting user per week (3), and DAU/MAU (5) over a trailing p_days window (default 30, clamped 1-365; MAU is always trailing 30 days). Feed-opens-per-day (4) is tracked client-side via communityGrowthAnalytics.ts / PostHog, not this function.';

revoke all on function public.community_growth_metrics(int) from public;
grant execute on function public.community_growth_metrics(int) to service_role;
