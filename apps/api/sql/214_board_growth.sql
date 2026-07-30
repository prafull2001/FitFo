-- Growth & acquisition metrics for the admin data board.
--
-- Answers: where do users come from, and do they ever start using the
-- product. Everything the board renders comes from a single RPC,
-- `board_growth_metrics(p_days)`, so the API layer never runs ad-hoc
-- aggregation and every number here is reproducible from one function body.
--
-- Schema notes / honesty caveats (read before changing anything below):
--
--  * `profiles` is FitFo's own backend-auth user table (004_profiles_backend_auth.sql),
--    not Supabase auth.users. A row can only be inserted once one identity
--    method has been proven (see profiles_identity_present_check, extended by
--    096/070/009/130) — phone OTP, Apple, Google, username+password, or a
--    verified email OTP. There is no separate "signup started but not
--    verified" row anywhere in this schema (no pending/otp-request table
--    survives past verification), so "signed up" and "row exists in
--    profiles" are the same event.
--
--  * Because of that constraint, a literal "signed up -> verified" funnel
--    step would be 100% by construction for the *whole* population. The one
--    place that constraint does NOT force a proven contact channel is
--    username+password signup (096_profile_password_auth.sql,
--    auth.py:password_signup) — it requires no phone/email/OAuth at all. So
--    "verified/authenticated" here specifically means "has at least one
--    proven contact channel" (phone, email, apple_user_id or
--    google_user_id), which meaningfully separates username+password-only
--    accounts from everyone else instead of reporting a fake 100% step.
--
--  * Signup-method attribution is a best-effort classification, not a stored
--    fact: there is no signup_method/auth_provider/linked_at column anywhere.
--    app/routers/auth.py DOES tag an analytics event with auth_method
--    ('phone_otp','email_otp','apple','google','email_password',
--    'username_password') at signup time, but that event goes to product
--    analytics (PostHog), never to Postgres — so it is not queryable here.
--    We infer method from which identity columns are populated NOW, which
--    can drift from the true original method when a user later links a
--    second method (e.g. an apple sign-in linking a phone via
--    auth.py:link_phone_verify, or a phone account linking Google via
--    link_google). Precedence below resolves ambiguity, most-certain first:
--    password-based methods are unambiguous (only password flows ever touch
--    password_hash), so they're checked first; apple/google next; phone
--    OTP next; verified-email-only last.
--
--  * Acquisition-surface attribution: `referrals` (046) is the FitFo Pro
--    referral ledger — one row per *accepted* referred signup, no "invite
--    sent" event exists (046's own header notes "no deferred deep-link
--    vendor in v1"), so there is no true invites-sent count and therefore no
--    true accept-rate. K-factor below is computed the only honest way this
--    schema supports: accepted referred signups per distinct referrer, which
--    already has acceptance baked in. `coaching_community_referrals` (151)
--    is a *different* loop (bring-a-friend into a paid coach community, 50%
--    off reward) and is reported as its own bucket, not merged into the Pro
--    referral loop. `coaching_presale_leads` / `coaching_2on1_presale_leads`
--    only become attributable once `redeemed_profile_id` is stamped (072,
--    102) — a presale lead that never redeemed a code never touches
--    `profiles` and is invisible to this function (as it should be: they
--    never became a user). `coaching_leads` (036_coaching_schema.sql) is the
--    coaching *sales* pipeline (converted_client_id -> coaching_clients, not
--    profiles) and has no profile linkage at all, so it is intentionally
--    excluded — including it would either silently drop rows or require
--    guessing a join that doesn't exist. `admin_managed_codes` (104) has no
--    direct profile linkage either; its redemptions surface only as
--    `profiles.creator_pass_code` / `profiles.creator_code_trial_code`
--    (the same columns admin_audience.py already reads), so that's how it's
--    attributed here.
--
--  * There is NO genuine "organic discovery" signal in this schema (no
--    UTM/app-store-attribution capture at signup). Per product decision,
--    anything left after subtracting every known channel is labeled
--    "Unattributed", never assumed to be organic — see acquisition_mix.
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

create extension if not exists pgcrypto;

create or replace function public.board_growth_metrics(p_days int default 30)
returns table (
  signups_total                       bigint,
  prior_signups_total                 bigint,
  signups_daily                       jsonb,
  signups_weekly                      jsonb,
  funnel                              jsonb,
  onboarded_rate_pct                  numeric,
  prior_onboarded_rate_pct            numeric,
  activated_rate_pct                  numeric,
  prior_activated_rate_pct            numeric,
  median_hours_to_first_workout       numeric,
  prior_median_hours_to_first_workout numeric,
  p90_hours_to_first_workout          numeric,
  never_worked_out_share_pct          numeric,
  signup_method_mix                   jsonb,
  acquisition_mix                     jsonb,
  unattributed_users                  bigint,
  referred_signups_window             bigint,
  referring_users_window              bigint,
  k_factor                            numeric,
  prior_k_factor                      numeric,
  referral_share_pct                  numeric,
  prior_referral_share_pct            numeric,
  platform_mix                        jsonb,
  wow_growth_pct                      numeric,
  compounding_weekly_growth_pct       numeric
)
language sql
stable
as $$
  with window_days as (
    -- Clamp like community_growth_metrics/admin_app_version_breakdown: 1-365, default 30.
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      timezone('utc', now()) - make_interval(days => w.days) as start_at,
      timezone('utc', now())                                 as end_at,
      -- immediately preceding window of equal length, for prior_* deltas
      timezone('utc', now()) - make_interval(days => 2 * w.days) as prior_start_at,
      timezone('utc', now()) - make_interval(days => w.days)     as prior_end_at
    from window_days w
  ),
  new_profiles as (
    select p.id, p.created_at, p.phone, p.email, p.apple_user_id, p.google_user_id,
           p.password_hash, p.username
    from public.profiles p, bounds b
    where p.created_at >= b.start_at and p.created_at < b.end_at
  ),
  prior_profiles as (
    select p.id, p.created_at
    from public.profiles p, bounds b
    where p.created_at >= b.prior_start_at and p.created_at < b.prior_end_at
  ),
  -- ── signup time series (daily + weekly, oldest -> newest) ───────────────
  daily_series as (
    select
      to_char(d::date, 'YYYY-MM-DD') as label,
      count(np.id)::numeric as value
    from bounds b
    cross join generate_series(date_trunc('day', b.start_at), date_trunc('day', b.end_at), interval '1 day') as d
    left join new_profiles np
      on date_trunc('day', np.created_at) = d
    group by d
    order by d
  ),
  weekly_series as (
    select
      to_char(date_trunc('week', w)::date, 'YYYY-MM-DD') as label,
      count(np.id)::numeric as value
    from bounds b
    cross join generate_series(date_trunc('week', b.start_at), date_trunc('week', b.end_at), interval '1 week') as w
    left join new_profiles np
      on date_trunc('week', np.created_at) = w
    group by w
    order by w
  ),
  -- ── activation funnel ────────────────────────────────────────────────
  onboarded as (
    select np.id from new_profiles np
    join public.profile_onboarding po on po.user_id = np.id
  ),
  first_workout as (
    -- Real workouts only (224_board_real_workout.sql) — a rest_day/
    -- streak_freeze/admin_streak_restore backfill row is not the user
    -- "activating"; without this, a streak-freeze spent before any genuine
    -- session would falsely count as the first workout.
    select cw.user_id, min(cw.completed_at) as first_at
    from public.real_completed_workouts cw
    join new_profiles np on np.id = cw.user_id
    group by cw.user_id
  ),
  workout_counts as (
    -- real_completed_workouts (224): a logged rest day or streak freeze is not
    -- a second workout, so it must not satisfy a funnel step about training.
    select cw.user_id, count(*)::bigint as n
    from public.real_completed_workouts cw
    join new_profiles np on np.id = cw.user_id
    group by cw.user_id
  ),
  week2_workout as (
    -- "workout in week 2": a real workout 7-14 days after signup (224 view —
    -- synthetic rest-day/freeze rows would otherwise fake week-2 retention).
    select distinct cw.user_id
    from public.real_completed_workouts cw
    join new_profiles np on np.id = cw.user_id
    where cw.completed_at >= np.created_at + interval '7 days'
      and cw.completed_at <  np.created_at + interval '14 days'
  ),
  funnel_counts as (
    select
      (select count(*) from new_profiles) as signed_up,
      (
        select count(*) from new_profiles np
        where np.phone is not null
           or np.email is not null
           or np.apple_user_id is not null
           or np.google_user_id is not null
      ) as verified,
      (select count(*) from new_profiles np where np.username is not null) as username_set,
      (select count(*) from onboarded) as onboarded,
      (select count(*) from first_workout) as first_workout,
      (select count(*) from workout_counts where n >= 2) as second_workout,
      (select count(*) from week2_workout) as week2_workout
  ),
  -- ── time to first workout ───────────────────────────────────────────
  ttfw as (
    select
      extract(epoch from (fw.first_at - np.created_at)) / 3600.0 as hours
    from new_profiles np
    join first_workout fw on fw.user_id = np.id
    where fw.first_at >= np.created_at
  ),
  -- prior-window activation rate (for delta), independently time-censored the
  -- same way as the current window since both windows are equal length.
  prior_activated as (
    -- Real workouts only (224_board_real_workout.sql) — same activation
    -- signal as `first_workout` above, applied to the prior comparison
    -- window so the current/prior activation rates stay apples-to-apples.
    select count(*) as n
    from prior_profiles pp
    where exists (
      select 1 from public.real_completed_workouts cw where cw.user_id = pp.id
    )
  ),
  prior_onboarded as (
    select count(*) as n
    from prior_profiles pp
    where exists (
      select 1 from public.profile_onboarding po where po.user_id = pp.id
    )
  ),
  prior_ttfw as (
    -- Real workouts only (224_board_real_workout.sql) — same reasoning as
    -- `ttfw` below (which inherits the filter via `first_workout`); a
    -- synthetic backfill can be timestamped earlier than the user's actual
    -- first session and would otherwise understate time-to-first-workout.
    select extract(epoch from (min(cw.completed_at) - pp.created_at)) / 3600.0 as hours
    from prior_profiles pp
    join public.real_completed_workouts cw on cw.user_id = pp.id
    group by pp.id, pp.created_at
    having min(cw.completed_at) >= pp.created_at
  ),
  -- ── signup method mix (best-effort; see header comment) ─────────────
  method_labelled as (
    select
      case
        when np.password_hash is not null and np.email is not null then 'Email + password'
        when np.password_hash is not null then 'Username + password'
        when np.apple_user_id is not null then 'Apple'
        when np.google_user_id is not null then 'Google'
        when np.phone is not null then 'Phone (OTP)'
        when np.email is not null then 'Email (OTP)'
        else 'Unknown'
      end as method
    from new_profiles np
  ),
  method_mix as (
    select method as label, count(*)::numeric as value
    from method_labelled
    group by method
  ),
  -- ── acquisition surface mix (priority order; see header comment) ─────
  referred_ids as (
    select r.referred_id as id from public.referrals r, bounds b
    where r.referred_id in (select id from new_profiles)
      and r.created_at >= b.start_at and r.created_at < b.end_at
  ),
  community_invited_ids as (
    select cr.referred_profile_id as id from public.coaching_community_referrals cr, bounds b
    where cr.referred_profile_id in (select id from new_profiles)
      and cr.created_at >= b.start_at and cr.created_at < b.end_at
  ),
  presale_ids as (
    select cpl.redeemed_profile_id as id
    from public.coaching_presale_leads cpl
    where cpl.redeemed_profile_id in (select id from new_profiles)
    union
    select tpl.redeemed_profile_id as id
    from public.coaching_2on1_presale_leads tpl
    where tpl.redeemed_profile_id in (select id from new_profiles)
  ),
  acquisition_labelled as (
    select
      np.id,
      case
        when np.id in (select id from referred_ids) then 'Referral'
        when np.id in (select id from community_invited_ids) then 'Community invite'
        when np.id in (select id from presale_ids) then 'Coach presale lead'
        when exists (
          select 1 from public.profiles p
          where p.id = np.id and (p.creator_pass_code is not null or p.creator_pass_redeemed_at is not null)
        ) then 'Creator pass'
        when exists (
          select 1 from public.profiles p
          where p.id = np.id and p.creator_code_trial_code is not null
        ) then 'Creator code'
        else 'Unattributed'
      end as channel
    from new_profiles np
  ),
  acquisition_mix as (
    select channel as label, count(*)::numeric as value
    from acquisition_labelled
    group by channel
  ),
  -- ── referral loop health (current window) ───────────────────────────
  referral_loop as (
    select
      count(*)::bigint as referred_signups,
      count(distinct r.referrer_id)::bigint as referring_users
    from public.referrals r, bounds b
    where r.created_at >= b.start_at and r.created_at < b.end_at
  ),
  prior_referral_loop as (
    select
      count(*)::bigint as referred_signups,
      count(distinct r.referrer_id)::bigint as referring_users
    from public.referrals r, bounds b
    where r.created_at >= b.prior_start_at and r.created_at < b.prior_end_at
  ),
  -- ── platform mix for new users (latest snapshot per user) ───────────
  platform_labelled as (
    select coalesce(nullif(trim(a.platform), ''), 'unknown') as platform
    from public.user_app_activity a
    join new_profiles np on np.id = a.user_id
  ),
  platform_mix as (
    select platform as label, count(*)::numeric as value
    from platform_labelled
    group by platform
  ),
  -- ── week-over-week + compounding weekly growth ───────────────────────
  last_7d as (
    select count(*)::numeric as n from new_profiles np, bounds b
    where np.created_at >= b.end_at - interval '7 days' and np.created_at < b.end_at
  ),
  prior_7d as (
    select count(*)::numeric as n from public.profiles p, bounds b
    where p.created_at >= b.end_at - interval '14 days' and p.created_at < b.end_at - interval '7 days'
  ),
  weekly_growth_rates as (
    -- geometric-mean weekly growth across the full weekly series, for a
    -- compounding rate; only meaningful with at least 2 non-empty weeks.
    select
      value,
      lag(value) over (order by label) as prev_value
    from weekly_series
  ),
  compounding as (
    select
      case
        when count(*) filter (where prev_value > 0) >= 1 then
          (exp(avg(ln(value / prev_value)) filter (where prev_value > 0 and value > 0)) - 1) * 100.0
        else null
      end as rate_pct
    from weekly_growth_rates
  )
  select
    (select signed_up from funnel_counts)::bigint as signups_total,
    (select count(*) from prior_profiles)::bigint as prior_signups_total,
    (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'value', value) order by label), '[]'::jsonb) from daily_series) as signups_daily,
    (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'value', value) order by label), '[]'::jsonb) from weekly_series) as signups_weekly,
    (
      select jsonb_build_array(
        jsonb_build_object('label', 'Signed up', 'value', fc.signed_up),
        jsonb_build_object('label', 'Verified / authenticated', 'value', fc.verified),
        jsonb_build_object('label', 'Username set', 'value', fc.username_set),
        jsonb_build_object('label', 'Onboarding complete', 'value', fc.onboarded),
        jsonb_build_object('label', 'First workout logged', 'value', fc.first_workout),
        jsonb_build_object('label', 'Second workout logged', 'value', fc.second_workout),
        jsonb_build_object('label', 'Workout in week 2', 'value', fc.week2_workout)
      )
      from funnel_counts fc
    ) as funnel,
    round(
      100.0 * (select onboarded from funnel_counts) / nullif((select signed_up from funnel_counts), 0), 1
    ) as onboarded_rate_pct,
    round(
      100.0 * (select n from prior_onboarded) / nullif((select count(*) from prior_profiles), 0), 1
    ) as prior_onboarded_rate_pct,
    round(
      100.0 * (select first_workout from funnel_counts) / nullif((select signed_up from funnel_counts), 0), 1
    ) as activated_rate_pct,
    round(
      100.0 * (select n from prior_activated) / nullif((select count(*) from prior_profiles), 0), 1
    ) as prior_activated_rate_pct,
    (select percentile_cont(0.5) within group (order by hours) from ttfw) as median_hours_to_first_workout,
    (select percentile_cont(0.5) within group (order by hours) from prior_ttfw) as prior_median_hours_to_first_workout,
    (select percentile_cont(0.9) within group (order by hours) from ttfw) as p90_hours_to_first_workout,
    round(
      100.0 * ((select signed_up from funnel_counts) - (select first_workout from funnel_counts))
        / nullif((select signed_up from funnel_counts), 0), 1
    ) as never_worked_out_share_pct,
    (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'value', value) order by value desc), '[]'::jsonb) from method_mix) as signup_method_mix,
    (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'value', value) order by value desc), '[]'::jsonb) from acquisition_mix) as acquisition_mix,
    -- coalesce: acquisition_mix is GROUP BY-produced, so it has no
    -- 'Unattributed' row at all when every signup in the window was
    -- attributed. Without this the scalar subquery returns NULL and the UI
    -- shows "—" (reads as "we don't know") for what is really a clean zero.
    coalesce(
      (select value::bigint from acquisition_mix where label = 'Unattributed'),
      0
    ) as unattributed_users,
    (select referred_signups from referral_loop) as referred_signups_window,
    (select referring_users from referral_loop) as referring_users_window,
    round(
      (select referred_signups from referral_loop)::numeric / nullif((select referring_users from referral_loop), 0), 2
    ) as k_factor,
    round(
      (select referred_signups from prior_referral_loop)::numeric / nullif((select referring_users from prior_referral_loop), 0), 2
    ) as prior_k_factor,
    round(
      100.0 * (select referred_signups from referral_loop) / nullif((select signed_up from funnel_counts), 0), 1
    ) as referral_share_pct,
    round(
      100.0 * (select referred_signups from prior_referral_loop) / nullif((select count(*) from prior_profiles), 0), 1
    ) as prior_referral_share_pct,
    (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'value', value) order by value desc), '[]'::jsonb) from platform_mix) as platform_mix,
    round(
      100.0 * ((select n from last_7d) - (select n from prior_7d)) / nullif((select n from prior_7d), 0), 1
    ) as wow_growth_pct,
    round((select rate_pct from compounding), 1) as compounding_weekly_growth_pct
  from window_days;
$$;

comment on function public.board_growth_metrics(int) is
  'Growth & acquisition board: signups (daily/weekly), activation funnel, time-to-first-workout, signup-method mix, acquisition-surface mix, referral-loop K-factor, platform mix, and week-over-week growth over a trailing p_days window (default 30, clamped 1-365). See migration header for attribution caveats. Never throws on an empty database.';

revoke all on function public.board_growth_metrics(int) from public;
grant execute on function public.board_growth_metrics(int) to service_role;
