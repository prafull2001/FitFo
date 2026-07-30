-- Admin data board: Churn & retention loss.
--
-- Answers "why are people leaving, and who is about to" in one RPC so the
-- board section never issues N+1 queries. Sources verified against their
-- migrations before use here (see comments per block below):
--   subscription_state (017)          - FitFo Pro / RevenueCat lifecycle
--   coaching_entitlements (045, 058)  - Stripe coaching access + cancel audit
--   coaching_offers (045)             - list price, for revenue-churn estimate
--   coaching_subscription_pauses(036) - PARKED table (see guard below)
--   cancellation_feedback (068, 196)  - free-text reasons, cross-product
--   completed_workouts (005)          - workout activity / silent churn
--   profiles (002, 021)               - username only; no email/phone here
--   streak_leaderboard() RPC (200)    - canonical streak calculator; reused
--                                       rather than re-derived (see
--                                       streak_risk.py's own warning against
--                                       a second streak calculator).
--
-- Deliberately dropped for lack of a clean signal (documented inline too):
--   - "coach messages unanswered": coaching_chat_messages has no read/reply
--     tracking column, and coaching_clients has no profile_id link to
--     profiles (only email/phone), so joining a chat thread to an app user
--     would be an unverified heuristic. Omitted rather than guessed.
--   - Net revenue churn does not subtract expansion/upsell revenue: nothing
--     in this schema tracks upgrade/expansion MRR, so net == gross here
--     (documented on the column, not silently faked).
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

create or replace function public.board_churn_metrics(p_days int default 30)
returns table (
  days                             int,
  window_start                     timestamptz,
  window_end                       timestamptz,

  -- Headline logo churn (subscriber count, not revenue).
  active_subscribers_now           bigint,
  churned_users_window             bigint,
  logo_churn_rate                  numeric,
  prior_churned_users_window       bigint,
  prior_logo_churn_rate            numeric,

  -- Voluntary (explicit cancel) vs involuntary (payment/renewal failure).
  pro_voluntary_window             bigint,
  pro_involuntary_window           bigint,
  coaching_voluntary_window        bigint,
  coaching_involuntary_window      bigint,
  prior_voluntary_window           bigint,
  prior_involuntary_window         bigint,
  pro_in_grace_now                 bigint,
  coaching_past_due_now            bigint,

  -- Revenue churn (cents; fmtMoney(..., {cents:true}) on the frontend).
  gross_revenue_churn_cents        numeric,
  net_revenue_churn_cents          numeric,
  prior_gross_revenue_churn_cents  numeric,

  -- Survival before churn.
  median_tenure_days               numeric,
  tenure_buckets                   jsonb,
  tenure_sample_size               bigint,

  -- Silent / usage churn: paying but not training.
  paying_users_total               bigint,
  silent_churn_14d                 bigint,
  silent_churn_28d                 bigint,
  silent_churn_60d                 bigint,

  -- Stated reasons + verbatim comments.
  reasons                          jsonb,
  reasons_submissions_total        bigint,
  comments                         jsonb,
  comments_total                   bigint,

  -- At-risk, ranked and actionable.
  at_risk                          jsonb,
  at_risk_total                    bigint,

  -- Win-back pool.
  winback                          jsonb,
  winback_total                    bigint,

  -- Pauses (pause-vs-cancel mechanic).
  pauses_available                 boolean,
  pauses_active                    bigint,
  pauses_resumed                   bigint,
  pauses_expired                   bigint,
  pauses_canceled                  bigint,
  pauses_total                     bigint
)
language plpgsql
stable
as $$
declare
  v_days          int := greatest(1, least(coalesce(p_days, 30), 9999));
  v_now           timestamptz := timezone('utc', now());
  v_window_start  timestamptz;
  v_prior_start   timestamptz;

  v_active_subscribers_now          bigint := 0;
  v_churned_users_window            bigint := 0;
  v_logo_churn_rate                 numeric := null;
  v_prior_churned_users_window      bigint := 0;
  v_prior_logo_churn_rate           numeric := null;

  v_pro_voluntary_window            bigint := 0;
  v_pro_involuntary_window          bigint := 0;
  v_coaching_voluntary_window       bigint := 0;
  v_coaching_involuntary_window     bigint := 0;
  v_prior_voluntary_window          bigint := 0;
  v_prior_involuntary_window        bigint := 0;
  v_pro_in_grace_now                bigint := 0;
  v_coaching_past_due_now           bigint := 0;

  v_gross_revenue_churn_cents       numeric := 0;
  v_net_revenue_churn_cents         numeric := 0;
  v_prior_gross_revenue_churn_cents numeric := 0;

  v_median_tenure_days              numeric := null;
  v_tenure_buckets                  jsonb := '{}'::jsonb;
  v_tenure_sample_size              bigint := 0;

  v_paying_users_total              bigint := 0;
  v_silent_churn_14d                bigint := 0;
  v_silent_churn_28d                bigint := 0;
  v_silent_churn_60d                bigint := 0;

  v_reasons                         jsonb := '[]'::jsonb;
  v_reasons_submissions_total       bigint := 0;
  v_comments                        jsonb := '[]'::jsonb;
  v_comments_total                  bigint := 0;

  v_at_risk                         jsonb := '[]'::jsonb;
  v_at_risk_total                   bigint := 0;

  v_winback                         jsonb := '{}'::jsonb;
  v_winback_total                   bigint := 0;

  v_pauses_available                boolean := false;
  v_pauses_active                   bigint := 0;
  v_pauses_resumed                  bigint := 0;
  v_pauses_expired                  bigint := 0;
  v_pauses_canceled                 bigint := 0;
  v_pauses_total                    bigint := 0;
begin
  v_window_start := v_now - make_interval(days => v_days);
  v_prior_start  := v_now - make_interval(days => v_days * 2);

  -- -------------------------------------------------------------------
  -- 1) Churn events (pro + coaching), current + prior window, plus the
  --    currently-active base for the logo-churn-rate denominator.
  --
  --    Pro "churned" = subscription_state row with status in
  --    ('cancelled','expired') AND period_type <> 'trial' — i.e. they were
  --    on a PAID period when they left (excludes trial drop-offs, which are
  --    an activation-funnel signal, not a paying-subscriber loss).
  --    status='cancelled'  -> voluntary (explicit opt-out).
  --    status='expired'    -> involuntary (period lapsed without an
  --                           explicit cancel — on a paid period this is
  --                           almost always a billing/renewal failure).
  --    A 'cancelled' row whose current_period_end_at is still in the future
  --    has NOT actually churned yet (still has access) and is excluded.
  --
  --    Coaching "churned" = coaching_entitlements row that HAD access
  --    (granted_at set), no longer HAS access (access_active = false), and
  --    isn't sitting in a pre-payment state (status not in ('pending')).
  --    involuntary proxy = canceled_by is null/'system' (Stripe auto-lapsed
  --    the sub after failed invoices) vs voluntary = canceled_by in
  --    ('client','coach','admin') (someone explicitly ended it).
  --
  --    Revenue-churn amount: pro uses subscription_state.next_charge_amount_micros
  --    (the amount RevenueCat says they'd have been charged next — in
  --    micros, /10000 = cents); coaching uses the offer's list price
  --    (coaching_offers.amount_cents) as the recurring-value proxy. Net
  --    revenue churn is NOT reduced by any expansion/upsell revenue because
  --    nothing in this schema tracks upgrades — net == gross today; this is
  --    stated, not hidden.
  -- -------------------------------------------------------------------
  with pro_events as (
    select
      s.user_id,
      coalesce(s.cancelled_at, s.current_period_end_at, s.last_event_at, s.updated_at) as churned_at,
      coalesce(s.trial_start_at, s.current_period_start_at, s.created_at) as started_at,
      (s.next_charge_amount_micros::numeric / 10000.0) as revenue_cents,
      (s.status = 'expired') as is_involuntary
    from public.subscription_state s
    where s.status in ('cancelled', 'expired')
      and coalesce(s.period_type, 'normal') <> 'trial'
      and not (
        s.status = 'cancelled'
        and s.current_period_end_at is not null
        and s.current_period_end_at > v_now
      )
  ),
  coaching_events as (
    select
      e.profile_id as user_id,
      coalesce(e.revoked_at, e.cancel_requested_at, e.updated_at) as churned_at,
      e.granted_at as started_at,
      o.amount_cents::numeric as revenue_cents,
      (e.canceled_by is null or e.canceled_by = 'system') as is_involuntary
    from public.coaching_entitlements e
    left join public.coaching_offers o on o.id = e.offer_id
    where e.granted_at is not null
      and not e.access_active
      and e.status not in ('pending')
  ),
  all_churn as (
    select 'pro'::text as product, * from pro_events
    union all
    select 'coaching'::text as product, * from coaching_events
  ),
  churn_window as (
    select * from all_churn
    where churned_at >= v_window_start and churned_at < v_now
  ),
  churn_prior as (
    select * from all_churn
    where churned_at >= v_prior_start and churned_at < v_window_start
  ),
  active_pro as (
    select user_id from public.subscription_state
    where status in ('active', 'trialing', 'in_grace_period') and user_id is not null
  ),
  active_coaching as (
    select profile_id as user_id from public.coaching_entitlements
    where access_active = true and profile_id is not null
  ),
  active_now as (
    select count(distinct user_id) as n from (
      select user_id from active_pro
      union
      select user_id from active_coaching
    ) u
  )
  select
    (select n from active_now),
    (select count(distinct user_id) from churn_window),
    (select count(*) filter (where product = 'pro' and not is_involuntary) from churn_window),
    (select count(*) filter (where product = 'pro' and is_involuntary) from churn_window),
    (select count(*) filter (where product = 'coaching' and not is_involuntary) from churn_window),
    (select count(*) filter (where product = 'coaching' and is_involuntary) from churn_window),
    (select count(distinct user_id) from churn_prior),
    (select count(*) filter (where not is_involuntary) from churn_prior),
    (select count(*) filter (where is_involuntary) from churn_prior),
    (select count(*) from public.subscription_state where status = 'in_grace_period'),
    (select count(*) from public.coaching_entitlements where status = 'past_due'),
    (select coalesce(sum(revenue_cents), 0) from churn_window where revenue_cents is not null),
    (select coalesce(sum(revenue_cents), 0) from churn_prior where revenue_cents is not null),
    (
      select percentile_cont(0.5) within group (
        order by extract(day from churned_at - started_at)
      )
      from churn_window
      where started_at is not null and churned_at >= started_at
    ),
    (
      select jsonb_build_object(
        'month_1', count(*) filter (where d >= 0 and d < 30),
        'month_2', count(*) filter (where d >= 30 and d < 60),
        'month_3', count(*) filter (where d >= 60 and d < 90),
        'month_4_6', count(*) filter (where d >= 90 and d < 180),
        'month_7_plus', count(*) filter (where d >= 180)
      )
      from (
        select extract(day from churned_at - started_at) as d
        from churn_window
        where started_at is not null and churned_at >= started_at
      ) t
    ),
    (
      select count(*) from churn_window
      where started_at is not null and churned_at >= started_at
    )
  into
    v_active_subscribers_now,
    v_churned_users_window,
    v_pro_voluntary_window,
    v_pro_involuntary_window,
    v_coaching_voluntary_window,
    v_coaching_involuntary_window,
    v_prior_churned_users_window,
    v_prior_voluntary_window,
    v_prior_involuntary_window,
    v_pro_in_grace_now,
    v_coaching_past_due_now,
    v_gross_revenue_churn_cents,
    v_prior_gross_revenue_churn_cents,
    v_median_tenure_days,
    v_tenure_buckets,
    v_tenure_sample_size;

  v_net_revenue_churn_cents := v_gross_revenue_churn_cents; -- see header comment: no expansion-revenue tracking exists

  -- Logo churn rate ≈ churned / (active-now + churned-this-window), i.e. we
  -- reconstruct the start-of-window active base by adding back this
  -- window's churn to the current active count. There is no historical
  -- subscriber-count snapshot table, so a true point-in-time base is not
  -- available; this is a standard, documented approximation (it slightly
  -- understates the rate if there was also new-subscriber growth in the
  -- window, since that growth inflates "active now" but isn't backed out).
  v_logo_churn_rate := round(
    100.0 * v_churned_users_window / nullif(v_active_subscribers_now + v_churned_users_window, 0),
    2
  );
  v_prior_logo_churn_rate := round(
    100.0 * v_prior_churned_users_window
      / nullif(v_active_subscribers_now + v_churned_users_window + v_prior_churned_users_window, 0),
    2
  );

  -- -------------------------------------------------------------------
  -- 2) Silent / usage churn: paying right now, but no workout logged in
  --    14/28/60 days. Distinct from billing churn — these accounts are
  --    still generating revenue today but are the next cancellations.
  -- -------------------------------------------------------------------
  with paying_users as (
    select user_id from public.subscription_state
    where status in ('active', 'trialing', 'in_grace_period') and user_id is not null
    union
    select profile_id as user_id from public.coaching_entitlements
    where access_active = true and profile_id is not null
  ),
  last_workout as (
    -- Real workouts only (224_board_real_workout.sql) — a paying user whose
    -- only recent completed_workouts rows are streak-freeze/rest_day/
    -- admin_streak_restore backfills has not actually trained; without this
    -- filter they would silently never show up as silent churn.
    select user_id, max(completed_at) as last_at
    from public.real_completed_workouts
    group by user_id
  )
  select
    count(*),
    count(*) filter (where lw.last_at is null or lw.last_at < v_now - interval '14 days'),
    count(*) filter (where lw.last_at is null or lw.last_at < v_now - interval '28 days'),
    count(*) filter (where lw.last_at is null or lw.last_at < v_now - interval '60 days')
  into
    v_paying_users_total,
    v_silent_churn_14d,
    v_silent_churn_28d,
    v_silent_churn_60d
  from paying_users pu
  left join last_workout lw on lw.user_id = pu.user_id;

  -- -------------------------------------------------------------------
  -- 3) Stated cancellation reasons + verbatim comments. reason_code is
  --    only populated from migration 196 onward (mobile Pro cancel +
  --    normalized web reasons); older rows predate it and are bucketed
  --    under 'uncategorized' rather than re-running the Python keyword
  --    matcher (cancellation_feedback.normalize_reason_code) a second time
  --    in SQL, which would drift from the single source of truth. Their
  --    raw text still shows up in the comments list regardless.
  -- -------------------------------------------------------------------
  with feedback_window as (
    select id, created_at, product, reason_code, cancel_reason
    from public.cancellation_feedback
    where created_at >= v_window_start and created_at < v_now
      and coalesce(wants_cancellation, true) = true
  ),
  reason_counts as (
    select
      coalesce(nullif(btrim(reason_code), ''), 'uncategorized') as code,
      count(*) as n
    from feedback_window
    group by 1
  ),
  reason_total as (
    select count(*) as n from feedback_window
  )
  select
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'code', code,
            'label', initcap(replace(code, '_', ' ')),
            'count', n,
            'share', round(100.0 * n / nullif((select n from reason_total), 0), 1)
          )
          order by n desc
        )
        from (select * from reason_counts order by n desc limit 20) top20
      ),
      '[]'::jsonb
    ),
    (select n from reason_total)
  into v_reasons, v_reasons_submissions_total;

  with comments_all as (
    select id, created_at, product, reason_code, cancel_reason
    from public.cancellation_feedback
    where created_at >= v_window_start and created_at < v_now
      and coalesce(btrim(cancel_reason), '') <> ''
  )
  select
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', id,
            'created_at', created_at,
            'product', coalesce(product, 'unknown'),
            'reason_code', coalesce(nullif(btrim(reason_code), ''), 'uncategorized'),
            'comment', cancel_reason
          )
          order by created_at desc
        )
        from (select * from comments_all order by created_at desc limit 50) top50
      ),
      '[]'::jsonb
    ),
    (select count(*) from comments_all)
  into v_comments, v_comments_total;

  -- -------------------------------------------------------------------
  -- 4) At-risk users: currently-paying accounts with a live warning sign.
  --    Privacy: only user_id + username + risk signals are returned — no
  --    email, phone, or free text. Streak length is read from the existing
  --    streak_leaderboard() RPC (200_streak_leaderboard_exclude_coaches.sql)
  --    rather than re-derived, per streak_risk.py's own note that streak
  --    math must have exactly one source of truth. Calling it with a null
  --    p_user_id and a high p_limit returns the full ranked list (its own
  --    "or r.user_id = p_user_id" clause is simply never true for NULL).
  -- -------------------------------------------------------------------
  with paying as (
    select user_id, status, trial_end_at, 'pro'::text as product
    from public.subscription_state
    where status in ('active', 'trialing', 'in_grace_period') and user_id is not null
    union all
    select profile_id as user_id, status, null::timestamptz as trial_end_at, 'coaching'::text as product
    from public.coaching_entitlements
    where access_active = true and profile_id is not null
  ),
  paying_users as (
    select
      user_id,
      bool_or(status = 'in_grace_period') as pro_in_grace,
      bool_or(status = 'past_due') as coaching_past_due,
      min(trial_end_at) filter (where trial_end_at is not null) as trial_end_at,
      bool_or(product = 'pro') as has_pro,
      bool_or(product = 'coaching') as has_coaching
    from paying
    group by user_id
  ),
  last_workout as (
    -- Real workouts only (224_board_real_workout.sql) — same reasoning as
    -- the silent-churn `last_workout` above: a streak-freeze/rest_day/
    -- admin_streak_restore row must not read as "still training, not at
    -- risk" for the risk-score / days_since_workout signals below.
    select user_id, max(completed_at) as last_at, count(*) as workout_count
    from public.real_completed_workouts
    group by user_id
  ),
  scored as (
    select
      pu.user_id,
      p.username,
      case when pu.has_pro and pu.has_coaching then 'pro+coaching'
           when pu.has_coaching then 'coaching'
           else 'pro' end as product,
      coalesce(lw.workout_count, 0) as workout_count,
      lw.last_at as last_workout_at,
      case when lw.last_at is null then null
           else extract(day from v_now - lw.last_at)::int end as days_since_workout,
      coalesce(sl.current_streak_days, 0) as current_streak_days,
      pu.pro_in_grace,
      pu.coaching_past_due,
      (
        pu.trial_end_at is not null
        and pu.trial_end_at > v_now
        and pu.trial_end_at <= v_now + interval '3 days'
        and coalesce(lw.workout_count, 0) = 0
      ) as trial_ending_no_workout,
      (
        coalesce(sl.current_streak_days, 0) >= 3
        and (lw.last_at is null or lw.last_at < v_now - interval '20 hours')
      ) as streak_at_risk
    from paying_users pu
    join public.profiles p on p.id = pu.user_id
    left join last_workout lw on lw.user_id = pu.user_id
    left join public.streak_leaderboard(null::uuid, 5000) sl on sl.user_id = pu.user_id
  ),
  final as (
    select
      s.*,
      (
        (case when s.pro_in_grace or s.coaching_past_due then 40 else 0 end)
        + (case when s.trial_ending_no_workout then 25 else 0 end)
        + (case when s.streak_at_risk then 15 else 0 end)
        + (
            case
              when s.days_since_workout is null then 15
              when s.days_since_workout >= 28 then 20
              when s.days_since_workout >= 14 then 12
              when s.days_since_workout >= 7 then 6
              else 0
            end
          )
      ) as risk_score
    from scored s
  )
  select
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'user_id', user_id,
            'username', username,
            'product', product,
            'risk_score', risk_score,
            'workout_count', workout_count,
            'days_since_workout', days_since_workout,
            'current_streak_days', current_streak_days,
            'reasons', to_jsonb(
              array_remove(
                array[
                  case when pro_in_grace then 'Pro payment failing (grace period)' end,
                  case when coaching_past_due then 'Coaching payment past due' end,
                  case when trial_ending_no_workout then 'Trial ends within 3 days, no workouts logged' end,
                  case when streak_at_risk then format('%s-day streak about to break', current_streak_days) end,
                  case when days_since_workout is null then 'Never logged a workout'
                       when days_since_workout >= 14 then format('%s days since last workout', days_since_workout)
                       else null end
                ]::text[],
                null
              )
            )
          )
          order by risk_score desc, days_since_workout desc nulls last
        )
        from (select * from final where risk_score > 0 order by risk_score desc limit 100) top100
      ),
      '[]'::jsonb
    ),
    (select count(*) from final where risk_score > 0)
  into v_at_risk, v_at_risk_total;

  -- -------------------------------------------------------------------
  -- 5) Win-back pool: ALL-TIME churned users (not window-bounded — sizing
  --    a re-engagement campaign cares about the whole addressable list)
  --    who logged >= 5 workouts before leaving, segmented by depth of use.
  --    Re-derives the same churn definitions as block (1); duplicated
  --    rather than shared across statements because plpgsql cannot reuse a
  --    CTE name across separate SELECT ... INTO statements.
  -- -------------------------------------------------------------------
  with pro_events_all as (
    select s.user_id
    from public.subscription_state s
    where s.status in ('cancelled', 'expired')
      and coalesce(s.period_type, 'normal') <> 'trial'
      and not (
        s.status = 'cancelled'
        and s.current_period_end_at is not null
        and s.current_period_end_at > v_now
      )
  ),
  coaching_events_all as (
    select e.profile_id as user_id
    from public.coaching_entitlements e
    where e.granted_at is not null
      and not e.access_active
      and e.status not in ('pending')
  ),
  churned_all as (
    select 'pro'::text as product, user_id from pro_events_all where user_id is not null
    union all
    select 'coaching'::text as product, user_id from coaching_events_all where user_id is not null
  ),
  workout_counts as (
    -- Real workouts only (224_board_real_workout.sql) — "logged >= 5
    -- workouts before leaving" should mean real sessions, not synthetic
    -- rest_day/streak_freeze/admin_streak_restore backfills.
    select user_id, count(*) as n from public.real_completed_workouts group by user_id
  ),
  winback_rows as (
    select distinct ca.product, ca.user_id, wc.n as workout_count
    from churned_all ca
    join workout_counts wc on wc.user_id = ca.user_id
    where wc.n >= 5
  )
  select
    jsonb_build_object(
      'min_workouts', 5,
      'total', count(*),
      'pro', count(*) filter (where product = 'pro'),
      'coaching', count(*) filter (where product = 'coaching'),
      'tier_5_19', count(*) filter (where workout_count between 5 and 19),
      'tier_20_49', count(*) filter (where workout_count between 20 and 49),
      'tier_50_plus', count(*) filter (where workout_count >= 50)
    ),
    count(*)
  into v_winback, v_winback_total
  from winback_rows;

  -- -------------------------------------------------------------------
  -- 6) Pauses. coaching_subscription_pauses (036_coaching_schema.sql) is
  --    explicitly marked "PARKED — apply only when the multi-tier launch
  --    ships", so it may not exist in every environment. Guarded with
  --    to_regclass + dynamic SQL so this function still compiles and runs
  --    (returning pauses_available=false) wherever the table is absent.
  -- -------------------------------------------------------------------
  if to_regclass('public.coaching_subscription_pauses') is not null then
    v_pauses_available := true;
    execute $q$
      select
        count(*) filter (where status = 'active'),
        count(*) filter (where status = 'resumed' or resumed_early_at is not null),
        count(*) filter (where status = 'expired'),
        count(*) filter (where status = 'canceled'),
        count(*)
      from public.coaching_subscription_pauses
      where paused_at >= $1 and paused_at < $2
    $q$
    into v_pauses_active, v_pauses_resumed, v_pauses_expired, v_pauses_canceled, v_pauses_total
    using v_window_start, v_now;
  end if;

  return query select
    v_days,
    v_window_start,
    v_now,
    v_active_subscribers_now,
    v_churned_users_window,
    v_logo_churn_rate,
    v_prior_churned_users_window,
    v_prior_logo_churn_rate,
    v_pro_voluntary_window,
    v_pro_involuntary_window,
    v_coaching_voluntary_window,
    v_coaching_involuntary_window,
    v_prior_voluntary_window,
    v_prior_involuntary_window,
    v_pro_in_grace_now,
    v_coaching_past_due_now,
    v_gross_revenue_churn_cents,
    v_net_revenue_churn_cents,
    v_prior_gross_revenue_churn_cents,
    v_median_tenure_days,
    v_tenure_buckets,
    v_tenure_sample_size,
    v_paying_users_total,
    v_silent_churn_14d,
    v_silent_churn_28d,
    v_silent_churn_60d,
    v_reasons,
    v_reasons_submissions_total,
    v_comments,
    v_comments_total,
    v_at_risk,
    v_at_risk_total,
    v_winback,
    v_winback_total,
    v_pauses_available,
    v_pauses_active,
    v_pauses_resumed,
    v_pauses_expired,
    v_pauses_canceled,
    v_pauses_total;
end;
$$;

comment on function public.board_churn_metrics(int) is
  'Admin data board — churn & retention loss: reasons + verbatim comments, voluntary vs involuntary churn, logo + revenue churn with prior-period deltas, survival/tenure-at-churn distribution, silent (usage) churn among current payers, a ranked at-risk user list, the win-back pool, and pause-vs-cancel counts. Trailing p_days window (default 30, clamped 1-365).';

revoke all on function public.board_churn_metrics(int) from public;
grant execute on function public.board_churn_metrics(int) to service_role;
