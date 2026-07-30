-- Community & virality board — the social graph, feed, challenges, DMs, and
-- moderation load, for the admin data board.
--
-- Design notes (verified against sql/107, 108, 111, 110, 114/117, 131, 152,
-- 176, 177, 100, 204, 205, 210, 211, 212, 035):
--
--   * This function absorbs (does not duplicate) `community_growth_metrics`
--     (212): reaction latency, % reacted within an hour, reactions/active
--     user/week, and DAU/MAU are read by app.services.board_community by
--     calling app.services.community_growth_metrics.get_community_growth_metrics()
--     directly and merging the result. The only feed-health number computed
--     HERE that 212 does not already provide is the zero-engagement share
--     (community_posts.reaction_count / comment_count are denormalized
--     columns kept in sync by the API, so this is a cheap direct read).
--
--   * Migrations 210 (comments, comment reactions, DMs, location pins,
--     public-challenge columns on `challenges`) and 211/212 may not be
--     applied to a given database yet even though they sort before this file
--     numerically — per repo convention, .sql files are applied by an
--     operator, not automatically in lockstep with what's on disk. This
--     function is written so CREATE FUNCTION always succeeds and so a
--     missing 210 degrades only the blocks that need it:
--       - Brand-new tables (community_post_comments, community_comment_reactions,
--         dm_threads, dm_messages, dm_reports) are guarded with
--         `to_regclass(...) is not null` before being queried.
--       - New columns bolted onto pre-existing tables (profiles.location_*,
--         challenges.is_official/join_policy/participant_count/description/
--         cover_emoji) are guarded with a nested BEGIN/EXCEPTION block
--         (`undefined_column`) since `to_regclass` can't see column-level
--         changes — the table itself already exists.
--     Every other table referenced (friend_requests, user_friends,
--     friend_notification_log, challenges/challenge_participants/
--     challenge_events/challenge_verification_*, friend_challenges,
--     workout_group_*, community_chat_reports, community_moderator_applications,
--     community_programming_intakes/community_user_programs/
--     community_weekly_checkins/community_program_change_requests/
--     community_program_review_flags) predates 210 and is assumed present.
--
--   * Moderation schema gap worth flagging explicitly: `dm_reports` (210) has
--     no status/resolved_at column at all — a DM report can never be marked
--     resolved in the schema as it stands, so every dm_report ever filed
--     counts as open/unresolved here. `community_chat_reports` (177) has a
--     status but still no resolved_at, so its median-resolution latency can't
--     be computed either — only `community_program_review_flags` (204) has a
--     real resolved_at timestamp. median_resolution_hours is computed from
--     that table alone; open_reports_total and oldest_unresolved_hours span
--     all three sources. This is a real gap, not a query bug — surfaced via
--     the `moderation_schema_gap` output flag so the UI can say so instead of
--     implying a resolution time this data cannot support.
--
--   * "Users at the freemium ceiling" (users_at_create_cap / users_at_join_cap)
--     is a raw count against the FREE_CHALLENGE_CREATES / FREE_CHALLENGE_JOINS
--     thresholds (app/services/freemium_limits.py, passed in as
--     p_free_creates / p_free_joins so the constant lives in one place). It
--     does NOT subtract users who have Fitfo Pro (and therefore never hit the
--     cap) — cross-referencing live subscription/entitlement state is out of
--     this domain's scope, so this reads as an upper bound on "users pressing
--     against the ceiling," not an exact count of blocked users. Noted in the
--     Kpi definition, not hidden.
--
--   * Retention-by-friend-count is a correlation, presented as one: two
--     independent point-in-time reads (retention_rate_friends_1plus vs
--     retention_rate_friends_0), not a controlled comparison. The UI must
--     label it as such.
--
-- Safe to re-run.

-- Prerequisite: completed_workouts (005). Inlined so this migration applies
-- without 224/213 first (language sql validates view references at CREATE time).
create or replace view public.real_completed_workouts as
select cw.*
from public.completed_workouts cw
where not (
  coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
  or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
);

revoke all on public.real_completed_workouts from public, anon, authenticated;
grant select on public.real_completed_workouts to service_role;

create or replace function public.board_community_metrics(
  p_days int default 30,
  p_free_creates int default 3,
  p_free_joins int default 5
)
returns table (
  days                                int,
  window_start                        timestamptz,
  prior_window_start                  timestamptz,

  -- Feed velocity ------------------------------------------------------
  posts_total                         bigint,
  prior_posts_total                   bigint,
  comments_total                      bigint,
  prior_comments_total                bigint,
  reactions_total                     bigint,
  prior_reactions_total               bigint,
  comments_available                  boolean,
  posts_series                        jsonb,
  reaction_kind_mix                   jsonb,

  -- Feed health (extends community_growth_metrics) ----------------------
  zero_engagement_share               numeric,
  prior_zero_engagement_share         numeric,

  -- Creator concentration ------------------------------------------------
  total_posters_alltime               bigint,
  total_users_alltime                 bigint,
  lurker_ratio                        numeric,
  window_posters                      bigint,
  top1pct_post_share                  numeric,
  top10pct_post_share                 numeric,

  -- Social graph ---------------------------------------------------------
  friend_requests_sent                bigint,
  prior_friend_requests_sent          bigint,
  friend_requests_accepted            bigint,
  prior_friend_requests_accepted      bigint,
  friend_accept_rate                  numeric,
  prior_friend_accept_rate            numeric,
  median_friends_per_user             numeric,
  share_users_1plus_friend            numeric,
  share_users_3plus_friend            numeric,
  retention_rate_friends_1plus        numeric,
  retention_rate_friends_0            numeric,

  -- Direct messages --------------------------------------------------------
  dm_available                        boolean,
  dm_threads_started                  bigint,
  prior_dm_threads_started            bigint,
  dm_messages_total                   bigint,
  prior_dm_messages_total             bigint,
  dm_reply_rate                       numeric,
  prior_dm_reply_rate                 numeric,
  dm_median_reply_latency_seconds     numeric,
  dm_dead_thread_share                numeric,
  prior_dm_dead_thread_share          numeric,

  -- Challenges -------------------------------------------------------------
  challenges_created                  bigint,
  prior_challenges_created            bigint,
  challenges_joined                   bigint,
  prior_challenges_joined             bigint,
  challenges_completed                bigint,
  prior_challenges_completed          bigint,
  challenge_completion_rate           numeric,
  prior_challenge_completion_rate     numeric,
  median_challenge_participants        numeric,
  challenge_join_per_create_ratio     numeric,
  verification_proofs_submitted       bigint,
  prior_verification_proofs_submitted bigint,
  peer_vote_participation_rate        numeric,
  free_challenge_creates_cap          int,
  free_challenge_joins_cap            int,
  users_at_create_cap                 bigint,
  users_at_join_cap                   bigint,

  -- Leaderboards & streaks as social loops ----------------------------------
  friend_overtakes_sent                bigint,
  prior_friend_overtakes_sent          bigint,
  overtake_next_day_workout_rate       numeric,
  leaderboard_eligible_users           bigint,

  -- Groups -------------------------------------------------------------------
  group_sessions_created               bigint,
  prior_group_sessions_created         bigint,
  group_sessions_multi_user_share      numeric,
  median_group_participants            numeric,
  group_messages_total                 bigint,
  prior_group_messages_total           bigint,

  -- Community programming -----------------------------------------------------
  programming_intakes                  bigint,
  prior_programming_intakes            bigint,
  active_user_programs                 bigint,
  weekly_checkins_total                bigint,
  prior_weekly_checkins_total          bigint,
  change_requests_total                bigint,
  prior_change_requests_total          bigint,
  change_requests_backlog              bigint,

  -- Moderation load -------------------------------------------------------------
  open_reports_total                   bigint,
  median_resolution_hours              numeric,
  oldest_unresolved_hours              numeric,
  moderator_applications_pending       bigint,
  moderation_schema_gap                boolean,
  moderation_queue                     jsonb,

  -- Location pins (aggregate only — never raw coordinates) -----------------------
  location_available                   boolean,
  location_opt_in_rate                 numeric,
  location_regions                     jsonb
)
language plpgsql
stable
as $$
declare
  v_days         int := greatest(1, least(coalesce(p_days, 30), 9999));
  v_free_creates int := greatest(1, coalesce(p_free_creates, 3));
  v_free_joins   int := greatest(1, coalesce(p_free_joins, 5));
  -- Deliberately `now()`, not `timezone('utc', now())`: the latter returns a
  -- naive `timestamp`, and assigning that into a `timestamptz` variable
  -- reinterprets it through the *session's* timezone before converting back
  -- to an instant — a silent no-op only when the session TimeZone happens to
  -- be UTC (true on Supabase by default, but not guaranteed). `now()` is
  -- already an unambiguous instant, so this sidesteps that fragility
  -- entirely rather than relying on the session setting.
  v_now          timestamptz := now();
  v_win_start    timestamptz;
  v_prior_start  timestamptz;
  v_has_comments boolean := to_regclass('public.community_post_comments') is not null;
  v_has_comment_reactions boolean := to_regclass('public.community_comment_reactions') is not null;
  v_has_dm       boolean := to_regclass('public.dm_threads') is not null
                              and to_regclass('public.dm_messages') is not null;
  v_has_dm_reports boolean := to_regclass('public.dm_reports') is not null;
  v_has_location boolean := false;
  v_has_challenge_official boolean := false;
  v_base_count  bigint := 0;
  v_base_oldest numeric;
  v_base_queue  jsonb := '[]'::jsonb;
  v_dm_count    bigint := 0;
  v_dm_oldest   numeric;
  v_dm_queue    jsonb := '[]'::jsonb;
  v_reaction_kinds         jsonb := '{}'::jsonb;
  v_comment_reaction_kinds jsonb := '{}'::jsonb;
begin
  v_win_start := v_now - make_interval(days => v_days);
  v_prior_start := v_now - make_interval(days => 2 * v_days);

  days := v_days;
  window_start := v_win_start;
  prior_window_start := v_prior_start;
  free_challenge_creates_cap := v_free_creates;
  free_challenge_joins_cap := v_free_joins;
  comments_available := v_has_comments;
  dm_available := v_has_dm;

  -- =====================================================================
  -- Feed velocity
  -- =====================================================================
  select count(*) into posts_total
  from public.community_posts p
  where p.status <> 'removed' and p.created_at >= v_win_start and p.created_at < v_now;

  select count(*) into prior_posts_total
  from public.community_posts p
  where p.status <> 'removed' and p.created_at >= v_prior_start and p.created_at < v_win_start;

  -- workout_posts (035) has no channel/status concept — a personal-feed post
  -- always counts.
  select posts_total + count(*) into posts_total
  from public.workout_posts wp
  where wp.created_at >= v_win_start and wp.created_at < v_now;

  select prior_posts_total + count(*) into prior_posts_total
  from public.workout_posts wp
  where wp.created_at >= v_prior_start and wp.created_at < v_win_start;

  select count(*) into reactions_total
  from public.community_reactions r
  where r.created_at >= v_win_start and r.created_at < v_now;

  select count(*) into prior_reactions_total
  from public.community_reactions r
  where r.created_at >= v_prior_start and r.created_at < v_win_start;

  if v_has_comments then
    select count(*) into comments_total
    from public.community_post_comments c
    where c.status = 'visible' and c.created_at >= v_win_start and c.created_at < v_now;

    select count(*) into prior_comments_total
    from public.community_post_comments c
    where c.status = 'visible' and c.created_at >= v_prior_start and c.created_at < v_win_start;
  else
    comments_total := null;
    prior_comments_total := null;
  end if;

  if v_has_comment_reactions then
    select reactions_total + count(*) into reactions_total
    from public.community_comment_reactions cr
    where cr.created_at >= v_win_start and cr.created_at < v_now;

    select prior_reactions_total + count(*) into prior_reactions_total
    from public.community_comment_reactions cr
    where cr.created_at >= v_prior_start and cr.created_at < v_win_start;
  end if;

  -- Posts-per-day series across both post surfaces.
  with daily as (
    select created_at::date as d, count(*) as n
    from public.community_posts
    where status <> 'removed' and created_at >= v_win_start and created_at < v_now
    group by 1
    union all
    select created_at::date as d, count(*) as n
    from public.workout_posts
    where created_at >= v_win_start and created_at < v_now
    group by 1
  ),
  daily_totals as (
    select d, sum(n) as n from daily group by d
  )
  select coalesce(jsonb_agg(jsonb_build_object('label', to_char(ds.d, 'Mon DD'), 'value', coalesce(dt.n, 0)) order by ds.d), '[]'::jsonb)
  into posts_series
  from generate_series(v_win_start::date, v_now::date, interval '1 day') as ds(d)
  left join daily_totals dt on dt.d = ds.d;

  -- Reaction-type mix (nine kinds per migration 210; four pre-210). Built as
  -- two independently-guarded passes merged in memory rather than one UNION
  -- ALL query, so a missing community_comment_reactions table (pre-210)
  -- never reaches the planner — a WHERE predicate on a boolean variable does
  -- NOT stop Postgres from needing to resolve the table in the FROM clause.
  select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) into v_reaction_kinds
  from (
    select kind, count(*)::bigint as n
    from public.community_reactions
    where created_at >= v_win_start and created_at < v_now
    group by kind
  ) x;

  if v_has_comment_reactions then
    select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) into v_comment_reaction_kinds
    from (
      select kind, count(*)::bigint as n
      from public.community_comment_reactions
      where created_at >= v_win_start and created_at < v_now
      group by kind
    ) x;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('label', kind, 'value', n) order by n desc), '[]'::jsonb)
  into reaction_kind_mix
  from (
    select kind, sum(n)::bigint as n
    from (
      select key as kind, value::bigint as n from jsonb_each_text(v_reaction_kinds)
      union all
      select key as kind, value::bigint as n from jsonb_each_text(v_comment_reaction_kinds)
    ) merged
    group by kind
    order by n desc
    limit 12
  ) totals;

  -- =====================================================================
  -- Feed health — zero-engagement share (the killer negative metric).
  -- community_posts.reaction_count / comment_count are denormalized and
  -- kept in sync by the API (community.py), so this is a direct read, not
  -- a re-derivation of what community_growth_metrics already computes.
  -- =====================================================================
  select round(
    100.0 * count(*) filter (where p.reaction_count = 0 and p.comment_count = 0)
      / nullif(count(*), 0),
    1
  )
  into zero_engagement_share
  from public.community_posts p
  where p.status <> 'removed' and p.created_at >= v_win_start and p.created_at < v_now;

  select round(
    100.0 * count(*) filter (where p.reaction_count = 0 and p.comment_count = 0)
      / nullif(count(*), 0),
    1
  )
  into prior_zero_engagement_share
  from public.community_posts p
  where p.status <> 'removed' and p.created_at >= v_prior_start and p.created_at < v_win_start;

  -- =====================================================================
  -- Creator concentration — all-time, so a short trailing window can't hide
  -- "three people make everything."
  -- =====================================================================
  select count(*) into total_users_alltime from public.profiles;

  select count(distinct p.author_profile_id) into total_posters_alltime
  from public.community_posts p
  where p.author_profile_id is not null and p.status <> 'removed';

  select round(100.0 * total_posters_alltime / nullif(total_users_alltime, 0), 1)
  into lurker_ratio;

  with author_counts as (
    select author_profile_id, count(*)::bigint as n
    from public.community_posts
    where author_profile_id is not null
      and status <> 'removed'
      and created_at >= v_win_start and created_at < v_now
    group by author_profile_id
  ),
  ranked as (
    select n, ntile(100) over (order by n desc) as pctile
    from author_counts
  ),
  totals as (
    select coalesce(sum(n), 0)::numeric as grand_total, count(*)::bigint as poster_n from author_counts
  )
  select
    (select poster_n from totals),
    round(100.0 * coalesce((select sum(n) from ranked where pctile = 1), 0) / nullif((select grand_total from totals), 0), 1),
    round(100.0 * coalesce((select sum(n) from ranked where pctile <= 10), 0) / nullif((select grand_total from totals), 0), 1)
  into window_posters, top1pct_post_share, top10pct_post_share;

  -- =====================================================================
  -- Social graph
  -- =====================================================================
  select count(*) into friend_requests_sent
  from public.friend_requests fr
  where fr.created_at >= v_win_start and fr.created_at < v_now;

  select count(*) into prior_friend_requests_sent
  from public.friend_requests fr
  where fr.created_at >= v_prior_start and fr.created_at < v_win_start;

  select count(*) into friend_requests_accepted
  from public.friend_requests fr
  where fr.status = 'accepted' and fr.responded_at >= v_win_start and fr.responded_at < v_now;

  select count(*) into prior_friend_requests_accepted
  from public.friend_requests fr
  where fr.status = 'accepted' and fr.responded_at >= v_prior_start and fr.responded_at < v_win_start;

  select round(100.0 * friend_requests_accepted / nullif(friend_requests_sent, 0), 1)
  into friend_accept_rate;
  select round(100.0 * prior_friend_requests_accepted / nullif(prior_friend_requests_sent, 0), 1)
  into prior_friend_accept_rate;

  with per_user as (
    select uf.user_id, count(*)::bigint as n
    from public.user_friends uf
    group by uf.user_id
  ),
  all_users as (
    -- Left join so users with zero friends (no row in per_user) count as 0,
    -- not "missing".
    select pr.id, coalesce(pu.n, 0) as n
    from public.profiles pr
    left join per_user pu on pu.user_id = pr.id
  )
  select
    percentile_cont(0.5) within group (order by n),
    round(100.0 * count(*) filter (where n >= 1) / nullif(count(*), 0), 1),
    round(100.0 * count(*) filter (where n >= 3) / nullif(count(*), 0), 1),
    count(*) filter (where n >= 1)
  into median_friends_per_user, share_users_1plus_friend, share_users_3plus_friend, leaderboard_eligible_users
  from all_users;

  -- Retention lift of having friends: a correlation, not causation — labelled
  -- as such in the UI. Users who signed up before the window started (so
  -- they've had the full window to be active or not), split by whether they
  -- have >= 1 friend (out-degree, same definition FREE_FRIENDS uses), and
  -- whether they logged a workout inside the trailing window.
  with per_user as (
    select uf.user_id, count(*)::bigint as n
    from public.user_friends uf
    group by uf.user_id
  ),
  cohort as (
    select
      pr.id,
      coalesce(pu.n, 0) >= 1 as has_friend,
      -- Real workouts only (224_board_real_workout.sql) — a rest_day/
      -- streak_freeze/admin_streak_restore backfill must not count as
      -- "active" for the friend-retention correlation below.
      exists (
        select 1 from public.real_completed_workouts cw
        where cw.user_id = pr.id and cw.completed_at >= v_win_start and cw.completed_at < v_now
      ) as active_in_window
    from public.profiles pr
    left join per_user pu on pu.user_id = pr.id
    where pr.created_at < v_win_start
  )
  select
    round(100.0 * count(*) filter (where has_friend and active_in_window) / nullif(count(*) filter (where has_friend), 0), 1),
    round(100.0 * count(*) filter (where not has_friend and active_in_window) / nullif(count(*) filter (where not has_friend), 0), 1)
  into retention_rate_friends_1plus, retention_rate_friends_0
  from cohort;

  -- =====================================================================
  -- Direct messages
  -- =====================================================================
  if v_has_dm then
    select count(*) into dm_threads_started
    from public.dm_threads t
    where t.created_at >= v_win_start and t.created_at < v_now;

    select count(*) into prior_dm_threads_started
    from public.dm_threads t
    where t.created_at >= v_prior_start and t.created_at < v_win_start;

    select count(*) into dm_messages_total
    from public.dm_messages m
    where m.status = 'visible' and m.created_at >= v_win_start and m.created_at < v_now;

    select count(*) into prior_dm_messages_total
    from public.dm_messages m
    where m.status = 'visible' and m.created_at >= v_prior_start and m.created_at < v_win_start;

    -- Reply rate / dead-thread share / reply latency, all keyed off threads
    -- STARTED in-window so each denominator is a coherent cohort.
    with started as (
      select t.id, t.created_at
      from public.dm_threads t
      where t.created_at >= v_win_start and t.created_at < v_now
    ),
    msgs as (
      select m.thread_id, m.sender_id, m.created_at,
             row_number() over (partition by m.thread_id order by m.created_at) as rn
      from public.dm_messages m
      join started s on s.id = m.thread_id
      where m.status = 'visible'
    ),
    thread_stats as (
      select
        s.id,
        count(msgs.thread_id) as msg_count,
        min(msgs.created_at) filter (where msgs.rn = 1) as first_at,
        min(msgs.created_at) filter (
          where msgs.rn > 1
        ) as second_msg_at
      from started s
      left join msgs on msgs.thread_id = s.id
      group by s.id
    )
    select
      round(100.0 * count(*) filter (where msg_count >= 2) / nullif(count(*) filter (where msg_count >= 1), 0), 1),
      round(100.0 * count(*) filter (where msg_count = 1) / nullif(count(*) filter (where msg_count >= 1), 0), 1),
      percentile_cont(0.5) within group (
        order by extract(epoch from (second_msg_at - first_at))
      ) filter (where second_msg_at is not null)
    into dm_reply_rate, dm_dead_thread_share, dm_median_reply_latency_seconds
    from thread_stats;

    with started as (
      select t.id
      from public.dm_threads t
      where t.created_at >= v_prior_start and t.created_at < v_win_start
    ),
    msgs as (
      select m.thread_id, count(*) as msg_count
      from public.dm_messages m
      join started s on s.id = m.thread_id
      where m.status = 'visible'
      group by m.thread_id
    )
    select
      round(100.0 * count(*) filter (where msgs.msg_count >= 2) / nullif(count(*), 0), 1),
      round(100.0 * count(*) filter (where coalesce(msgs.msg_count, 0) = 1) / nullif(count(*), 0), 1)
    into prior_dm_reply_rate, prior_dm_dead_thread_share
    from started
    left join msgs on msgs.thread_id = started.id;
  else
    dm_threads_started := null;
    prior_dm_threads_started := null;
    dm_messages_total := null;
    prior_dm_messages_total := null;
    dm_reply_rate := null;
    prior_dm_reply_rate := null;
    dm_median_reply_latency_seconds := null;
    dm_dead_thread_share := null;
    prior_dm_dead_thread_share := null;
  end if;

  -- =====================================================================
  -- Challenges
  -- =====================================================================
  begin
    select count(*) into challenges_created
    from public.challenges c
    where c.created_at >= v_win_start and c.created_at < v_now and coalesce(c.is_official, false) = false;

    select count(*) into prior_challenges_created
    from public.challenges c
    where c.created_at >= v_prior_start and c.created_at < v_win_start and coalesce(c.is_official, false) = false;

    v_has_challenge_official := true;
  exception when undefined_column then
    select count(*) into challenges_created
    from public.challenges c
    where c.created_at >= v_win_start and c.created_at < v_now;

    select count(*) into prior_challenges_created
    from public.challenges c
    where c.created_at >= v_prior_start and c.created_at < v_win_start;

    v_has_challenge_official := false;
  end;

  -- Legacy 1:1 friend_challenges (110) still counts as a "created" challenge
  -- from the challenger's point of view.
  select challenges_created + count(*) into challenges_created
  from public.friend_challenges fc
  where fc.created_at >= v_win_start and fc.created_at < v_now;

  select prior_challenges_created + count(*) into prior_challenges_created
  from public.friend_challenges fc
  where fc.created_at >= v_prior_start and fc.created_at < v_win_start;

  select count(*) into challenges_joined
  from public.challenge_participants cp
  join public.challenges c on c.id = cp.challenge_id
  where cp.role = 'member' and cp.invite_status = 'accepted'
    and cp.joined_at >= v_win_start and cp.joined_at < v_now;

  select count(*) into prior_challenges_joined
  from public.challenge_participants cp
  join public.challenges c on c.id = cp.challenge_id
  where cp.role = 'member' and cp.invite_status = 'accepted'
    and cp.joined_at >= v_prior_start and cp.joined_at < v_win_start;

  select count(*) into challenges_completed
  from public.challenges c
  where c.status = 'completed' and c.completed_at >= v_win_start and c.completed_at < v_now;

  select count(*) into prior_challenges_completed
  from public.challenges c
  where c.status = 'completed' and c.completed_at >= v_prior_start and c.completed_at < v_win_start;

  select challenges_completed + count(*) into challenges_completed
  from public.friend_challenges fc
  where fc.status = 'completed' and fc.completed_at >= v_win_start and fc.completed_at < v_now;

  select prior_challenges_completed + count(*) into prior_challenges_completed
  from public.friend_challenges fc
  where fc.status = 'completed' and fc.completed_at >= v_prior_start and fc.completed_at < v_win_start;

  select round(100.0 * challenges_completed / nullif(challenges_created, 0), 1) into challenge_completion_rate;
  select round(100.0 * prior_challenges_completed / nullif(prior_challenges_created, 0), 1) into prior_challenge_completion_rate;
  select round(challenges_joined::numeric / nullif(challenges_created, 0), 2) into challenge_join_per_create_ratio;

  select percentile_cont(0.5) within group (order by n)
  into median_challenge_participants
  from (
    select challenge_id, count(*)::bigint as n
    from public.challenge_participants
    where invite_status = 'accepted'
    group by challenge_id
  ) x;

  select count(*) into verification_proofs_submitted
  from public.challenge_verification_posts cvp
  where cvp.created_at >= v_win_start and cvp.created_at < v_now;

  select count(*) into prior_verification_proofs_submitted
  from public.challenge_verification_posts cvp
  where cvp.created_at >= v_prior_start and cvp.created_at < v_win_start;

  with proofs as (
    select cvp.id
    from public.challenge_verification_posts cvp
    where cvp.created_at >= v_win_start and cvp.created_at < v_now
  )
  select round(
    100.0 * count(*) filter (where exists (
      select 1 from public.challenge_verification_votes v where v.verification_post_id = proofs.id
    )) / nullif(count(*), 0),
    1
  )
  into peer_vote_participation_rate
  from proofs;

  -- Freemium ceiling: raw counts against the cap, all-time (lifetime caps),
  -- no pro-bypass filter (see header comment).
  select count(*) into users_at_create_cap
  from (
    select host_id
    from public.challenges
    where host_id is not null
    group by host_id
    having count(*) >= v_free_creates
  ) x;

  select count(*) into users_at_join_cap
  from (
    select cp.user_id
    from public.challenge_participants cp
    join public.challenges c on c.id = cp.challenge_id
    where cp.role = 'member' and cp.invite_status = 'accepted'
      and c.scope <> 'macro_public'
    group by cp.user_id
    having count(*) >= v_free_joins
  ) x;

  -- =====================================================================
  -- Leaderboards & streaks as social loops
  -- =====================================================================
  select count(*) into friend_overtakes_sent
  from public.friend_notification_log fnl
  where fnl.kind = 'friend-passed' and fnl.sent_at >= v_win_start and fnl.sent_at < v_now;

  select count(*) into prior_friend_overtakes_sent
  from public.friend_notification_log fnl
  where fnl.kind = 'friend-passed' and fnl.sent_at >= v_prior_start and fnl.sent_at < v_win_start;

  with overtakes as (
    select fnl.recipient_user_id, fnl.sent_at::date as sent_date
    from public.friend_notification_log fnl
    where fnl.kind = 'friend-passed' and fnl.sent_at >= v_win_start and fnl.sent_at < v_now
  )
  select round(
    100.0 * count(*) filter (where exists (
      select 1 from public.completed_workouts cw
      where cw.user_id = o.recipient_user_id
        and cw.completed_at::date = o.sent_date + 1
    )) / nullif(count(*), 0),
    1
  )
  into overtake_next_day_workout_rate
  from overtakes o;

  -- =====================================================================
  -- Groups
  -- =====================================================================
  select count(*) into group_sessions_created
  from public.workout_group_sessions gs
  where gs.created_at >= v_win_start and gs.created_at < v_now;

  select count(*) into prior_group_sessions_created
  from public.workout_group_sessions gs
  where gs.created_at >= v_prior_start and gs.created_at < v_win_start;

  with sizes as (
    select gs.id, count(gp.id) as n
    from public.workout_group_sessions gs
    left join public.workout_group_participants gp on gp.group_id = gs.id
    where gs.created_at >= v_win_start and gs.created_at < v_now
    group by gs.id
  )
  select
    round(100.0 * count(*) filter (where n >= 2) / nullif(count(*), 0), 1),
    percentile_cont(0.5) within group (order by n)
  into group_sessions_multi_user_share, median_group_participants
  from sizes;

  select count(*) into group_messages_total
  from public.workout_group_messages gm
  where gm.created_at >= v_win_start and gm.created_at < v_now;

  select count(*) into prior_group_messages_total
  from public.workout_group_messages gm
  where gm.created_at >= v_prior_start and gm.created_at < v_win_start;

  -- =====================================================================
  -- Community programming (204/205)
  -- =====================================================================
  select count(*) into programming_intakes
  from public.community_programming_intakes i
  where i.created_at >= v_win_start and i.created_at < v_now;

  select count(*) into prior_programming_intakes
  from public.community_programming_intakes i
  where i.created_at >= v_prior_start and i.created_at < v_win_start;

  select count(*) into active_user_programs
  from public.community_user_programs up
  where up.status in ('active', 'deload');

  select count(*) into weekly_checkins_total
  from public.community_weekly_checkins wc
  where wc.submitted_at >= v_win_start and wc.submitted_at < v_now;

  select count(*) into prior_weekly_checkins_total
  from public.community_weekly_checkins wc
  where wc.submitted_at >= v_prior_start and wc.submitted_at < v_win_start;

  select count(*) into change_requests_total
  from public.community_program_change_requests cr
  where cr.created_at >= v_win_start and cr.created_at < v_now;

  select count(*) into prior_change_requests_total
  from public.community_program_change_requests cr
  where cr.created_at >= v_prior_start and cr.created_at < v_win_start;

  -- "Backlog" = ever submitted, not yet emailed out (pending or failed) —
  -- there's no other resolution signal on this table.
  select count(*) into change_requests_backlog
  from public.community_program_change_requests cr
  where cr.email_status <> 'sent';

  -- =====================================================================
  -- Moderation load — see header comment re: dm_reports / community_chat_reports
  -- having no resolution timestamp.
  -- =====================================================================
  moderation_schema_gap := true; -- always true today; see header comment.

  select count(*) into moderator_applications_pending
  from public.community_moderator_applications a
  where a.status in ('new', 'reviewing');

  select
    percentile_cont(0.5) within group (order by extract(epoch from (resolved_at - created_at)) / 3600.0)
  into median_resolution_hours
  from public.community_program_review_flags
  where status = 'resolved' and resolved_at is not null
    and created_at >= v_win_start and created_at < v_now;

  -- dm_reports (210) is only ever referenced inside the `if` below, so when
  -- the table is absent PL/pgSQL never plans that statement (unlike a plain
  -- SQL function, it parses/plans each statement lazily at execution time) —
  -- no to_regclass gymnastics needed here, just a guarded branch.
  select
    count(*),
    max(extract(epoch from (v_now - created_at)) / 3600.0),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'type', item_type, 'reason', reason_code,
      'reporter_user_id', reporter_user_id, 'reported_user_id', reported_user_id,
      'created_at', created_at,
      'age_hours', round((extract(epoch from (v_now - created_at)) / 3600.0)::numeric, 1)
    ) order by created_at asc), '[]'::jsonb)
  into v_base_count, v_base_oldest, v_base_queue
  from (
    select ccr.id, 'chat_report' as item_type, ccr.reason as reason_code,
           ccr.reporter_profile_id as reporter_user_id,
           (select m.author_profile_id from public.community_chat_messages m where m.id = ccr.message_id) as reported_user_id,
           ccr.created_at
    from public.community_chat_reports ccr
    where ccr.status = 'open'
    union all
    select f.id, 'program_review_flag' as item_type, f.reason_code,
           null::uuid as reporter_user_id,
           f.user_id as reported_user_id,
           f.created_at
    from public.community_program_review_flags f
    where f.status = 'open'
  ) base;

  if v_has_dm_reports then
    select
      count(*),
      max(extract(epoch from (v_now - dr.created_at)) / 3600.0),
      coalesce(jsonb_agg(jsonb_build_object(
        'id', dr.id, 'type', 'dm_report', 'reason', dr.reason,
        'reporter_user_id', dr.reporter_id,
        'reported_user_id', (select m.sender_id from public.dm_messages m where m.id = dr.message_id),
        'created_at', dr.created_at,
        'age_hours', round((extract(epoch from (v_now - dr.created_at)) / 3600.0)::numeric, 1)
      ) order by dr.created_at asc), '[]'::jsonb)
    into v_dm_count, v_dm_oldest, v_dm_queue
    from public.dm_reports dr;
  end if;

  open_reports_total := v_base_count + v_dm_count;
  oldest_unresolved_hours := greatest(coalesce(v_base_oldest, 0), coalesce(v_dm_oldest, 0));
  if v_base_oldest is null and v_dm_oldest is null then
    oldest_unresolved_hours := null;
  end if;

  select coalesce(jsonb_agg(elem order by (elem ->> 'created_at')::timestamptz asc), '[]'::jsonb)
  into moderation_queue
  from (
    select elem
    from (
      select jsonb_array_elements(v_base_queue) as elem
      union all
      select jsonb_array_elements(v_dm_queue) as elem
    ) merged
    order by (elem ->> 'created_at')::timestamptz asc
    limit 50
  ) capped;

  -- =====================================================================
  -- Location pins — aggregate counts per region only, never coordinates.
  -- =====================================================================
  begin
    select round(
      100.0 * count(*) filter (where location_visibility <> 'off' and location_lat is not null)
        / nullif(count(*), 0),
      1
    )
    into location_opt_in_rate
    from public.profiles;

    select coalesce(jsonb_agg(jsonb_build_object('label', region_label, 'value', n) order by n desc), '[]'::jsonb)
    into location_regions
    from (
      select coalesce(nullif(location_region, ''), nullif(location_country, ''), 'Unknown') as region_label,
             count(*)::bigint as n
      from public.profiles
      where location_visibility <> 'off' and location_lat is not null
      group by 1
      order by n desc
      limit 20
    ) x;

    v_has_location := true;
  exception when undefined_column then
    location_opt_in_rate := null;
    location_regions := '[]'::jsonb;
    v_has_location := false;
  end;
  location_available := v_has_location;

  return next;
  return;
end;
$$;

comment on function public.board_community_metrics(int, int, int) is
  'Community & virality admin board: feed velocity/health, creator concentration, friend graph, DMs, challenges + freemium ceiling, leaderboard/streak social loops, groups, community programming, moderation load, and aggregate location opt-in. Reuses community_growth_metrics (212) rather than recomputing reaction latency / DAU-MAU. Degrades per-block when migrations 210/211/212 are not applied — see the header comment in this file.';

revoke all on function public.board_community_metrics(int, int, int) from public;
grant execute on function public.board_community_metrics(int, int, int) to service_role;
