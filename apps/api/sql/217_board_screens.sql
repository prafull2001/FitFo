-- Screen-by-screen product usage: DB-derived proxy metrics for the admin
-- data board's "Screens" section.
--
-- True per-screen view counts only exist in PostHog (see
-- app/services/board_screens.py, which queries `$screen` events via the
-- existing posthog_admin HogQL client). The database cannot tell us "how
-- many people saw WorkoutPreviewScreen" — it can only tell us "how many rows
-- got written by an action that screen enables". Those row counts are
-- PROXIES, not screen views, and app/services/board_screens.py labels them
-- as such everywhere they surface. This migration exists purely to compute
-- those proxies (and the crash-report rollup) in one cheap, cacheable call
-- instead of six separate round trips from Python.
--
-- Schema notes (verified against sql/005, 046, 139, 152, 210, 036/038):
--   * completed_workouts(user_id not null, completed_at) -- proxies the
--     ActiveWorkout -> WorkoutSummary -> WorkoutCelebration screens, none of
--     which have a distinct PostHog `$screen_name` today (see the comment
--     block in board_screens.py's SCREEN_INVENTORY).
--   * saved_workouts(user_id not null, saved_at) -- proxies
--     SavedLibraryScreen / SavedWorkoutsScreen.
--   * scheduled_workouts(user_id not null, created_at) -- proxies
--     ScheduledCalendarScreen / ScheduledConfirmationScreen.
--   * community_posts(author_profile_id nullable -- null for seeded/system
--     posts, created_at) -- proxies CommunityScreen. Seeded posts are
--     excluded via `author_profile_id is not null`.
--   * dm_messages(sender_id not null, created_at) from 210_viral_social_feed.sql --
--     proxies the direct-message surface, which is a modal reached from the
--     Community/feed tab rather than its own file under
--     apps/mobile/src/screens/, so it is reported separately and never
--     folded into the community_posts proxy. Guarded via
--     _board_dm_message_proxy when 210 is not applied yet.
--   * referrals(referrer_id not null, created_at) -- proxies ReferralScreen.
--   * coaching_clients(profile_id nullable -- null until the client links
--     their FitFo account per 038_coaching_client_link.sql, linked_at,
--     created_at) -- proxies CoachingCodeEntryScreen / CoachingIntroScreen
--     (the redemption/link moment). Only linked rows (profile_id not null)
--     count, since unlinked rows aren't tied to an app user at all.
--   * app_error_reports(error_type not null, created_at) -- the crash
--     surface. It has NO screen/component column (its closest-sounding
--     column, `approximate_area`, is actually device locale/timezone/
--     language, not a screen id -- see apps/mobile/src/lib/appErrorReport.ts
--     `getApproximateArea()`). So this migration can only roll crashes up
--     by `error_type`, not join them onto a screen; board_screens.py states
--     that gap explicitly rather than fabricating a screen join.
--
-- Safe to re-run.

-- dm_messages ships in 210_viral_social_feed.sql and may not exist yet when
-- this migration is applied. Guard with to_regclass + dynamic SQL (same
-- pattern as 216_board_churn / 221_board_community) so CREATE FUNCTION and
-- RPC calls succeed with zero DM proxies until 210 is applied.
create or replace function public._board_dm_message_proxy(
  p_win_start timestamptz,
  p_now_ts timestamptz
)
returns table (
  rows_n  bigint,
  users_n bigint
)
language plpgsql
stable
as $$
begin
  if to_regclass('public.dm_messages') is null then
    return query select 0::bigint, 0::bigint;
    return;
  end if;

  return query execute $q$
    select
      count(*)::bigint,
      count(distinct dm.sender_id)::bigint
    from public.dm_messages dm
    where dm.created_at >= $1
      and dm.created_at < $2
      and dm.status = 'visible'
  $q$
  using p_win_start, p_now_ts;
end;
$$;

create or replace function public.board_screen_proxy_metrics(p_days int default 30)
returns table (
  days                              int,

  workout_proxy_rows                bigint,
  workout_proxy_users               bigint,

  saved_library_proxy_rows          bigint,
  saved_library_proxy_users         bigint,

  scheduled_calendar_proxy_rows     bigint,
  scheduled_calendar_proxy_users    bigint,

  community_post_proxy_rows         bigint,
  community_post_proxy_users        bigint,

  direct_message_proxy_rows         bigint,
  direct_message_proxy_users        bigint,

  referral_proxy_rows               bigint,
  referral_proxy_users              bigint,

  coaching_link_proxy_rows          bigint,
  coaching_link_proxy_users         bigint,

  error_reports_total               bigint,
  top_error_types                   jsonb
)
language sql
stable
as $$
  with window_days as (
    -- Clamp like community_growth_metrics (212) / board_executive_metrics
    -- (213) do: 1-365 days, default 30.
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      timezone('utc', now()) as now_ts,
      timezone('utc', now()) - make_interval(days => w.days) as win_start
    from window_days w
  ),

  workout_proxy as (
    -- Real workouts only — exclude rest_day / streak_freeze /
    -- admin_streak_restore backfills (same predicate as
    -- real_completed_workouts in 224; inlined here so this migration never
    -- depends on that view existing first).
    select
      count(*)::bigint as rows_n,
      count(distinct cw.user_id)::bigint as users_n
    from public.completed_workouts cw, bounds b
    where cw.completed_at >= b.win_start and cw.completed_at < b.now_ts
      and not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
      )
  ),

  saved_library_proxy as (
    select
      count(*)::bigint as rows_n,
      count(distinct sw.user_id)::bigint as users_n
    from public.saved_workouts sw, bounds b
    where sw.saved_at >= b.win_start and sw.saved_at < b.now_ts
  ),

  scheduled_calendar_proxy as (
    select
      count(*)::bigint as rows_n,
      count(distinct sw.user_id)::bigint as users_n
    from public.scheduled_workouts sw, bounds b
    where sw.created_at >= b.win_start and sw.created_at < b.now_ts
  ),

  community_post_proxy as (
    select
      count(*)::bigint as rows_n,
      count(distinct cp.author_profile_id)::bigint as users_n
    from public.community_posts cp, bounds b
    where cp.created_at >= b.win_start and cp.created_at < b.now_ts
      and cp.author_profile_id is not null
  ),

  direct_message_proxy as (
    select dmp.rows_n, dmp.users_n
    from bounds b
    cross join lateral public._board_dm_message_proxy(b.win_start, b.now_ts) dmp
  ),

  referral_proxy as (
    select
      count(*)::bigint as rows_n,
      count(distinct r.referrer_id)::bigint as users_n
    from public.referrals r, bounds b
    where r.created_at >= b.win_start and r.created_at < b.now_ts
  ),

  coaching_link_proxy as (
    select
      count(*)::bigint as rows_n,
      count(distinct cc.profile_id)::bigint as users_n
    from public.coaching_clients cc, bounds b
    where coalesce(cc.linked_at, cc.created_at) >= b.win_start
      and coalesce(cc.linked_at, cc.created_at) < b.now_ts
      and cc.profile_id is not null
  ),

  error_window as (
    select aer.error_type
    from public.app_error_reports aer, bounds b
    where aer.created_at >= b.win_start and aer.created_at < b.now_ts
  ),
  error_totals as (
    select count(*)::bigint as total_n from error_window
  ),
  error_by_type as (
    select
      jsonb_agg(jsonb_build_object('error_type', error_type, 'count', n) order by n desc)
        as payload
    from (
      select coalesce(nullif(error_type, ''), 'unknown') as error_type, count(*) as n
      from error_window
      group by 1
      order by n desc
      limit 10
    ) top
  )

  select
    w.days,
    wp.rows_n, wp.users_n,
    sl.rows_n, sl.users_n,
    sc.rows_n, sc.users_n,
    cp.rows_n, cp.users_n,
    dm.rows_n, dm.users_n,
    rf.rows_n, rf.users_n,
    cl.rows_n, cl.users_n,
    coalesce((select total_n from error_totals), 0)::bigint,
    coalesce((select payload from error_by_type), '[]'::jsonb)
  from window_days w
  cross join workout_proxy wp
  cross join saved_library_proxy sl
  cross join scheduled_calendar_proxy sc
  cross join community_post_proxy cp
  cross join direct_message_proxy dm
  cross join referral_proxy rf
  cross join coaching_link_proxy cl;
$$;

comment on function public.board_screen_proxy_metrics(int) is
  'DB-derived PROXY counts for the admin data board Screens section over a trailing p_days window (default 30, clamped 1-365): completed_workouts (proxies ActiveWorkout/WorkoutSummary/WorkoutCelebration), saved_workouts (proxies SavedLibraryScreen/SavedWorkoutsScreen), scheduled_workouts (proxies ScheduledCalendarScreen), community_posts (proxies CommunityScreen, seeded posts excluded), dm_messages (proxies the direct-message surface), referrals (proxies ReferralScreen), coaching_clients linked rows (proxies CoachingCodeEntryScreen/CoachingIntroScreen), plus an app_error_reports rollup by error_type (NOT joinable to a screen -- app_error_reports has no screen column; its approximate_area column is device locale/timezone, not a screen id). None of these are real screen views; app/services/board_screens.py labels every one as a proxy and never adds them into a PostHog-derived number.';

revoke all on function public._board_dm_message_proxy(timestamptz, timestamptz) from public;
grant execute on function public._board_dm_message_proxy(timestamptz, timestamptz) to service_role;

revoke all on function public.board_screen_proxy_metrics(int) from public;
grant execute on function public.board_screen_proxy_metrics(int) to service_role;
