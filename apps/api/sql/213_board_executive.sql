-- Executive / investor summary for the admin data board.
--
-- The nine-to-twelve numbers that describe FitFo as a company: users, DAU/
-- MAU/WAU stickiness, activation, paying users + conversion, MRR/ARR +
-- net-new MRR, coaching GMV, workouts logged + per-active-user pace, a
-- week-over-week retention rate, and a quarter-to-date strip. Every prior-
-- period figure is computed inside this same function over the immediately
-- preceding window of equal length, so the UI's `delta()` helper always has
-- something honest to compare against.
--
-- Schema notes (verified against sql/002, 005, 017, 024, 036, 045, 048, 212):
--   * profiles has no plan/status column — "registered users" is just
--     count(*), "new users" is created_at in-window.
--   * completed_workouts.completed_at is the event timestamp; user_id is
--     not null, so it's always attributable.
--   * user_daily_activity (212) is the only table that can answer "distinct
--     users active on day X" — user_app_activity is a current-state
--     snapshot, not a history. DAU/WAU/MAU/retained-week and both time-series
--     below are keyed off it, and read as zero until 212 has been applied AND
--     has accumulated at least one window's worth of history. That limitation
--     is surfaced in the UI, not hidden here.
--   * subscription_state is the RC webhook mirror with a real per-user
--     `next_charge_amount_micros` + `product_id`. We normalize that to a
--     monthly figure (annual products divide by 12, detected by product_id
--     containing "annual"/"year" — the same convention
--     admin_revenuecat_metrics.py already relies on) rather than applying a
--     hardcoded list price, because the actual charge amount is already in
--     the row. Rows missing next_charge_amount_micros are excluded from MRR
--     (undercounts rather than guesses).
--   * coaching_entitlements.access_active is the documented source of truth
--     for coaching access (048/045 comments). Coaching MRR joins to
--     coaching_offers for amount_cents + billing_interval; entitlements
--     whose offer isn't a still-resolvable subscription (offer deleted, or
--     offer_type <> 'subscription') are excluded from MRR for the same
--     reason — no fabricated cadence.
--   * coaching_transactions.status only ever takes 'paid' | 'refunded' |
--     'partially_refunded' (048's check constraint) — GMV nets refunded_cents
--     off 'paid'/'partially_refunded' rows, mirroring
--     admin_business.py's _counts_paid_gross.
--   * Net-new MRR in the window is an approximation, not a ledger: FitFo
--     doesn't store a historical MRR time series, so "new" is subscriptions
--     whose earliest known start signal (trial_start_at, else
--     current_period_start_at, else created_at / granted_at) falls in the
--     window, and "churned" is those whose cancelled_at/revoked_at falls in
--     the window, valued at their last-known monthly amount. This is stated
--     in the Kpi definition, not just this comment.
--
-- Prerequisite: completed_workouts (005). The real_completed_workouts view
-- below is also defined standalone in 224_board_real_workout.sql; it is
-- inlined here so 213 applies without running 224 first (language sql bodies
-- validate view references at CREATE FUNCTION time).
--
-- Safe to re-run.

create or replace view public.real_completed_workouts as
select cw.*
from public.completed_workouts cw
where not (
  coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
  or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
);

revoke all on public.real_completed_workouts from public, anon, authenticated;
grant select on public.real_completed_workouts to service_role;

comment on view public.real_completed_workouts is
  'completed_workouts rows that are real training sessions, i.e. NOT tagged rest_day / admin_streak_restore / streak_freeze. Inlined by 213; canonical copy also in 224_board_real_workout.sql.';

create or replace function public.board_executive_metrics(p_days int default 30)
returns table (
  days                              int,
  window_start                      timestamptz,
  prior_window_start                timestamptz,

  total_users                       bigint,
  prior_total_users                 bigint,
  new_users_window                  bigint,
  prior_new_users_window            bigint,

  mau                               bigint,
  prior_mau                         bigint,
  wau                               bigint,
  prior_wau                         bigint,
  dau                               bigint,
  prior_dau                         bigint,
  dau_mau_ratio                     numeric,
  prior_dau_mau_ratio               numeric,
  latest_activity_date              date,

  activated_users_window            bigint,
  prior_activated_users_window      bigint,
  activation_rate                   numeric,
  prior_activation_rate             numeric,

  paying_app_users                  bigint,
  prior_paying_app_users            bigint,
  paying_coaching_clients           bigint,
  prior_paying_coaching_clients     bigint,
  paying_users_total                bigint,
  prior_paying_users_total          bigint,
  paid_conversion_rate              numeric,
  prior_paid_conversion_rate        numeric,

  app_mrr_cents                     numeric,
  coaching_mrr_cents                numeric,
  mrr_cents                         numeric,
  prior_mrr_cents                   numeric,
  arr_cents_implied                 numeric,
  net_new_mrr_cents_window          numeric,

  coaching_gmv_window_cents         numeric,
  prior_coaching_gmv_window_cents   numeric,

  workouts_window                   bigint,
  prior_workouts_window             bigint,
  active_users_window               bigint,
  workouts_per_active_user_week     numeric,
  prior_workouts_per_active_user_week numeric,

  retained_week_rate                numeric,
  prior_retained_week_rate          numeric,

  qtd                               jsonb,
  signups_series                    jsonb,
  dau_series                        jsonb,
  workouts_series                   jsonb
)
language sql
stable
as $$
  with window_days as (
    -- Clamp like community_growth_metrics does: 1-365 days, default 30.
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      timezone('utc', now())                                          as now_ts,
      timezone('utc', now()) - make_interval(days => w.days)          as win_start,
      timezone('utc', now()) - make_interval(days => 2 * w.days)      as prior_start
    from window_days w
  ),

  -- ---------------------------------------------------------------------
  -- Users: total, new-in-window, and the prior equal-length window.
  -- ---------------------------------------------------------------------
  user_counts as (
    select
      (select count(*) from public.profiles)::bigint as total_users,
      (
        select count(*) from public.profiles p, bounds b
        where p.created_at < b.win_start
      )::bigint as prior_total_users,
      (
        select count(*) from public.profiles p, bounds b
        where p.created_at >= b.win_start and p.created_at < b.now_ts
      )::bigint as new_users_window,
      (
        select count(*) from public.profiles p, bounds b
        where p.created_at >= b.prior_start and p.created_at < b.win_start
      )::bigint as prior_new_users_window
  ),

  -- ---------------------------------------------------------------------
  -- DAU/WAU/MAU off user_daily_activity (212). "Latest day we have data
  -- for", not "today", so a stale/empty table reads as zero, not a dip.
  -- ---------------------------------------------------------------------
  latest_day as (
    select max(activity_date) as d from public.user_daily_activity
  ),
  dau_calc as (
    select
      (
        select count(distinct a.user_id) from public.user_daily_activity a, latest_day ld
        where ld.d is not null and a.activity_date = ld.d
      )::bigint as dau,
      (
        select count(distinct a.user_id) from public.user_daily_activity a, latest_day ld
        where ld.d is not null and a.activity_date = ld.d - 1
      )::bigint as prior_dau
  ),
  wau_calc as (
    select
      (
        select count(distinct a.user_id) from public.user_daily_activity a, latest_day ld
        where ld.d is not null and a.activity_date > ld.d - 7 and a.activity_date <= ld.d
      )::bigint as wau,
      (
        select count(distinct a.user_id) from public.user_daily_activity a, latest_day ld
        where ld.d is not null and a.activity_date > ld.d - 14 and a.activity_date <= ld.d - 7
      )::bigint as prior_wau
  ),
  mau_calc as (
    select
      (
        select count(distinct a.user_id) from public.user_daily_activity a, latest_day ld
        where ld.d is not null and a.activity_date > ld.d - 30 and a.activity_date <= ld.d
      )::bigint as mau,
      (
        select count(distinct a.user_id) from public.user_daily_activity a, latest_day ld
        where ld.d is not null and a.activity_date > ld.d - 60 and a.activity_date <= ld.d - 30
      )::bigint as prior_mau
  ),
  -- Retained-week rate: share of this-week's actives who were also active
  -- the prior week (both trailing 7-day buckets ending on the latest known
  -- day, not calendar weeks — 212's DAU convention applied to a week).
  week_users as (
    select distinct a.user_id
    from public.user_daily_activity a, latest_day ld
    where ld.d is not null and a.activity_date > ld.d - 7 and a.activity_date <= ld.d
  ),
  prior_week_users as (
    select distinct a.user_id
    from public.user_daily_activity a, latest_day ld
    where ld.d is not null and a.activity_date > ld.d - 14 and a.activity_date <= ld.d - 7
  ),
  prior_prior_week_users as (
    select distinct a.user_id
    from public.user_daily_activity a, latest_day ld
    where ld.d is not null and a.activity_date > ld.d - 21 and a.activity_date <= ld.d - 14
  ),
  retention_calc as (
    select
      round(
        100.0 * (select count(*) from week_users w join prior_week_users p on p.user_id = w.user_id)
          / nullif((select count(*) from prior_week_users), 0),
        1
      ) as retained_week_rate,
      round(
        100.0 * (select count(*) from prior_week_users w join prior_prior_week_users p on p.user_id = w.user_id)
          / nullif((select count(*) from prior_prior_week_users), 0),
        1
      ) as prior_retained_week_rate
  ),

  -- ---------------------------------------------------------------------
  -- Activation: of the users who SIGNED UP in a given window, how many
  -- have completed >= 1 workout (ever, i.e. as of now — the current
  -- cohort has had less time to activate than the prior one, which is the
  -- normal caveat with "activated so far" cohort metrics).
  -- ---------------------------------------------------------------------
  activation_calc as (
    select
      (
        select count(distinct p.id)
        from public.profiles p, bounds b
        where p.created_at >= b.win_start and p.created_at < b.now_ts
          -- Real workouts only (224_board_real_workout.sql) — a user whose
          -- only completed_workouts row is a rest_day/streak_freeze/
          -- admin_streak_restore backfill has not actually activated.
          and exists (
            select 1 from public.real_completed_workouts cw where cw.user_id = p.id
          )
      )::bigint as activated_users_window,
      (
        select count(distinct p.id)
        from public.profiles p, bounds b
        where p.created_at >= b.prior_start and p.created_at < b.win_start
          and exists (
            select 1 from public.real_completed_workouts cw where cw.user_id = p.id
          )
      )::bigint as prior_activated_users_window
  ),

  -- ---------------------------------------------------------------------
  -- Paying users. App: subscription_state rows currently 'active' (paid,
  -- post-trial or paid-intro; excludes trialing/in_grace_period/cancelled/
  -- expired — grace-period payers are at-risk, not counted as healthy
  -- paying users here). Coaching: coaching_entitlements.access_active is
  -- the documented source of truth for coaching access.
  --
  -- paying_users_total is a DEDUPED headcount, not the sum of the two
  -- columns beside it. Two distinct overcounts have to be removed to make
  -- "paying users" mean people:
  --   1) a user paying for both the app and a coach appears in both systems;
  --   2) coaching_entitlements is one row per Stripe subscription, so a
  --      client of two coaches is two rows — counting rows counts contracts,
  --      not humans.
  -- Both are collapsed by reducing every payer to one identity key:
  -- 'p:<profile uuid>' where we have an app account, else 'e:<lower(email)>'
  -- for a coaching buyer who has not yet claimed/linked an app account
  -- (profile_id is nullable by design — see 045_coaching_billing.sql). An
  -- unlinked buyer therefore cannot be matched to an app subscriber and is
  -- counted as their own person; that is the honest floor, since the only
  -- shared key across the identity boundary is an email we may not have.
  -- ---------------------------------------------------------------------
  paying_app as (
    select count(distinct user_id)::bigint as n
    from public.subscription_state
    where status = 'active'
  ),
  paying_coaching as (
    -- Distinct coaching PEOPLE, not entitlement rows.
    select count(distinct
      case
        when ce.profile_id is not null then 'p:' || ce.profile_id::text
        else 'e:' || lower(btrim(ce.email))
      end
    )::bigint as n
    from public.coaching_entitlements ce
    where ce.access_active = true
  ),
  paying_identities as (
    select 'p:' || ss.user_id::text as ident
    from public.subscription_state ss
    where ss.status = 'active'
    union  -- UNION, not UNION ALL: this is the dedupe.
    select
      case
        when ce.profile_id is not null then 'p:' || ce.profile_id::text
        else 'e:' || lower(btrim(ce.email))
      end as ident
    from public.coaching_entitlements ce
    where ce.access_active = true
  ),
  paying_total as (
    select count(*)::bigint as n from paying_identities
  ),
  -- Conversion-rate numerator, deliberately NARROWER than paying_total.
  -- paid_conversion_rate is "share of REGISTERED APP USERS who pay", so its
  -- numerator and denominator must be drawn from the same population:
  -- profiles. A coaching buyer who has not linked an app account is a real
  -- paying customer (so they belong in paying_total) but is not a registered
  -- app user, so counting them here while the denominator counts only
  -- profiles produced rates above 100% — observed at 200% on seeded data
  -- where coaching grants preceded app signup. Joining to profiles bounds
  -- the ratio to reality.
  paying_identities_registered as (
    select ss.user_id as pid
    from public.subscription_state ss
    join public.profiles pr on pr.id = ss.user_id
    where ss.status = 'active'
    union
    select ce.profile_id as pid
    from public.coaching_entitlements ce
    join public.profiles pr on pr.id = ce.profile_id
    where ce.access_active = true
      and ce.profile_id is not null
  ),
  paying_registered as (
    select count(*)::bigint as n from paying_identities_registered
  ),
  -- "Prior" paying counts use the same start/cancel signals as the MRR
  -- churn calc below: active-as-of-window-start = has a start signal
  -- before window_start and (no cancel signal, or cancel signal is after
  -- window_start).
  paying_app_prior as (
    select count(distinct user_id)::bigint as n
    from public.subscription_state ss, bounds b
    where coalesce(ss.trial_start_at, ss.current_period_start_at, ss.created_at) < b.win_start
      and (ss.cancelled_at is null or ss.cancelled_at >= b.win_start)
      and ss.status in ('active', 'cancelled')
  ),
  paying_coaching_prior as (
    select count(distinct
      case
        when ce.profile_id is not null then 'p:' || ce.profile_id::text
        else 'e:' || lower(btrim(ce.email))
      end
    )::bigint as n
    from public.coaching_entitlements ce, bounds b
    where coalesce(ce.granted_at, ce.created_at) < b.win_start
      and (ce.revoked_at is null or ce.revoked_at >= b.win_start)
      and ce.status in ('active', 'cancelled', 'past_due')
  ),
  -- Same identity-key dedupe as paying_identities, reconstructed as of the
  -- start of the window so the delta compares headcount to headcount.
  paying_identities_prior as (
    select 'p:' || ss.user_id::text as ident
    from public.subscription_state ss, bounds b
    where coalesce(ss.trial_start_at, ss.current_period_start_at, ss.created_at) < b.win_start
      and (ss.cancelled_at is null or ss.cancelled_at >= b.win_start)
      and ss.status in ('active', 'cancelled')
    union
    select
      case
        when ce.profile_id is not null then 'p:' || ce.profile_id::text
        else 'e:' || lower(btrim(ce.email))
      end as ident
    from public.coaching_entitlements ce, bounds b
    where coalesce(ce.granted_at, ce.created_at) < b.win_start
      and (ce.revoked_at is null or ce.revoked_at >= b.win_start)
      and ce.status in ('active', 'cancelled', 'past_due')
  ),
  paying_total_prior as (
    select count(*)::bigint as n from paying_identities_prior
  ),
  -- Same profiles-bounded narrowing as paying_identities_registered, plus the
  -- profile must already have existed at window start so the prior rate's
  -- numerator and denominator (prior_total_users) describe the same instant.
  paying_identities_registered_prior as (
    select ss.user_id as pid
    from public.subscription_state ss
    join public.profiles pr on pr.id = ss.user_id
    cross join bounds b
    where coalesce(ss.trial_start_at, ss.current_period_start_at, ss.created_at) < b.win_start
      and (ss.cancelled_at is null or ss.cancelled_at >= b.win_start)
      and ss.status in ('active', 'cancelled')
      and pr.created_at < b.win_start
    union
    select ce.profile_id as pid
    from public.coaching_entitlements ce
    join public.profiles pr on pr.id = ce.profile_id
    cross join bounds b
    where coalesce(ce.granted_at, ce.created_at) < b.win_start
      and (ce.revoked_at is null or ce.revoked_at >= b.win_start)
      and ce.status in ('active', 'cancelled', 'past_due')
      and ce.profile_id is not null
      and pr.created_at < b.win_start
  ),
  paying_registered_prior as (
    select count(*)::bigint as n from paying_identities_registered_prior
  ),

  -- ---------------------------------------------------------------------
  -- App MRR: per-user monthly-normalized charge amount, from the RC
  -- webhook's own recorded next_charge_amount_micros (real price, not a
  -- guessed list price). Annual products (by product_id) are divided by 12.
  -- ---------------------------------------------------------------------
  app_mrr as (
    select coalesce(sum(
      case
        when ss.product_id ilike '%annual%' or ss.product_id ilike '%year%'
          then (ss.next_charge_amount_micros / 10000.0) / 12.0
        else (ss.next_charge_amount_micros / 10000.0)
      end
    ), 0)::numeric as cents
    from public.subscription_state ss
    where ss.status = 'active'
      and ss.next_charge_amount_micros is not null
      and ss.next_charge_amount_micros > 0
  ),
  -- Coaching MRR: active entitlements joined to their (still-resolvable)
  -- subscription offer, normalized to monthly by billing_interval.
  coaching_mrr as (
    select coalesce(sum(
      case co.billing_interval
        when 'year' then co.amount_cents / 12.0
        else co.amount_cents::numeric
      end
    ), 0)::numeric as cents
    from public.coaching_entitlements ce
    join public.coaching_offers co on co.id = ce.offer_id
    where ce.access_active = true
      and co.offer_type = 'subscription'
  ),
  -- Net-new MRR in the window: monthly value of subscriptions that started
  -- in-window minus the monthly value of subscriptions that ended in-window
  -- (see the migration-header comment for exactly what "started"/"ended"
  -- means for each system).
  app_mrr_started as (
    select coalesce(sum(
      case
        when ss.product_id ilike '%annual%' or ss.product_id ilike '%year%'
          then (ss.next_charge_amount_micros / 10000.0) / 12.0
        else (ss.next_charge_amount_micros / 10000.0)
      end
    ), 0)::numeric as cents
    from public.subscription_state ss, bounds b
    where ss.status = 'active'
      and ss.next_charge_amount_micros is not null
      and ss.next_charge_amount_micros > 0
      and coalesce(ss.trial_start_at, ss.current_period_start_at, ss.created_at) >= b.win_start
      and coalesce(ss.trial_start_at, ss.current_period_start_at, ss.created_at) < b.now_ts
  ),
  app_mrr_churned as (
    select coalesce(sum(
      case
        when ss.product_id ilike '%annual%' or ss.product_id ilike '%year%'
          then (ss.next_charge_amount_micros / 10000.0) / 12.0
        else (ss.next_charge_amount_micros / 10000.0)
      end
    ), 0)::numeric as cents
    from public.subscription_state ss, bounds b
    where ss.status in ('cancelled', 'expired')
      and ss.next_charge_amount_micros is not null
      and ss.next_charge_amount_micros > 0
      and ss.cancelled_at >= b.win_start
      and ss.cancelled_at < b.now_ts
  ),
  coaching_mrr_started as (
    select coalesce(sum(
      case co.billing_interval when 'year' then co.amount_cents / 12.0 else co.amount_cents::numeric end
    ), 0)::numeric as cents
    from public.coaching_entitlements ce
    join public.coaching_offers co on co.id = ce.offer_id
    cross join bounds b
    where ce.access_active = true
      and co.offer_type = 'subscription'
      and coalesce(ce.granted_at, ce.created_at) >= b.win_start
      and coalesce(ce.granted_at, ce.created_at) < b.now_ts
  ),
  coaching_mrr_churned as (
    select coalesce(sum(
      case co.billing_interval when 'year' then co.amount_cents / 12.0 else co.amount_cents::numeric end
    ), 0)::numeric as cents
    from public.coaching_entitlements ce
    join public.coaching_offers co on co.id = ce.offer_id
    cross join bounds b
    where ce.status in ('cancelled', 'expired')
      and co.offer_type = 'subscription'
      and ce.revoked_at >= b.win_start
      and ce.revoked_at < b.now_ts
  ),

  -- ---------------------------------------------------------------------
  -- Coaching GMV: net (gross - refunded) over 'paid'/'partially_refunded'
  -- rows, mirroring admin_business.py's _counts_paid_gross.
  -- ---------------------------------------------------------------------
  coaching_gmv as (
    select
      (
        select coalesce(sum(greatest(t.gross_cents - t.refunded_cents, 0)), 0)
        from public.coaching_transactions t, bounds b
        where t.status in ('paid', 'partially_refunded')
          and t.created_at >= b.win_start and t.created_at < b.now_ts
      )::numeric as window_cents,
      (
        select coalesce(sum(greatest(t.gross_cents - t.refunded_cents, 0)), 0)
        from public.coaching_transactions t, bounds b
        where t.status in ('paid', 'partially_refunded')
          and t.created_at >= b.prior_start and t.created_at < b.win_start
      )::numeric as prior_window_cents
  ),

  -- ---------------------------------------------------------------------
  -- Workouts logged, and pace per active user per week (active = distinct
  -- user_daily_activity users in the window, same denominator convention
  -- as 212's reactions_per_active_user_week).
  -- ---------------------------------------------------------------------
  workouts_calc as (
    select
      (
        select count(*) from public.real_completed_workouts cw, bounds b
        where cw.completed_at >= b.win_start and cw.completed_at < b.now_ts
      )::bigint as window_count,
      (
        select count(*) from public.real_completed_workouts cw, bounds b
        where cw.completed_at >= b.prior_start and cw.completed_at < b.win_start
      )::bigint as prior_window_count,
      (
        -- Same day-bucketed convention as the DAU/WAU/MAU CTEs above (not
        -- first_seen_at, which is a per-day "first touch" timestamp, not a
        -- window membership signal).
        select count(distinct a.user_id) from public.user_daily_activity a, bounds b
        where a.activity_date >= b.win_start::date and a.activity_date <= b.now_ts::date
      )::bigint as active_users_window
  ),

  -- ---------------------------------------------------------------------
  -- Quarter-to-date vs prior-quarter-comparable (same elapsed days into the
  -- quarter, so it's apples-to-apples rather than "partial quarter vs a
  -- full prior quarter").
  -- ---------------------------------------------------------------------
  quarter_bounds as (
    select
      date_trunc('quarter', timezone('utc', now())) as q_start,
      timezone('utc', now()) as now_ts
  ),
  quarter_bounds2 as (
    select
      q_start,
      now_ts,
      (now_ts - q_start) as elapsed,
      q_start - interval '3 months' as prior_q_start
    from quarter_bounds
  ),
  quarter_bounds3 as (
    select
      q_start, now_ts, prior_q_start,
      prior_q_start + elapsed as prior_q_comparable_end
    from quarter_bounds2
  ),
  qtd_calc as (
    select jsonb_build_object(
      'quarter_start', (select q_start from quarter_bounds3),
      'as_of', (select now_ts from quarter_bounds3),
      'users_qtd', (
        select count(*) from public.profiles p, quarter_bounds3 q
        where p.created_at >= q.q_start and p.created_at < q.now_ts
      ),
      'users_prior_quarter_comparable', (
        select count(*) from public.profiles p, quarter_bounds3 q
        where p.created_at >= q.prior_q_start and p.created_at < q.prior_q_comparable_end
      ),
      'workouts_qtd', (
        select count(*) from public.real_completed_workouts cw, quarter_bounds3 q
        where cw.completed_at >= q.q_start and cw.completed_at < q.now_ts
      ),
      'workouts_prior_quarter_comparable', (
        select count(*) from public.real_completed_workouts cw, quarter_bounds3 q
        where cw.completed_at >= q.prior_q_start and cw.completed_at < q.prior_q_comparable_end
      ),
      -- Revenue here is coaching GMV only — FitFo has no historical ledger
      -- of realized app-subscription revenue (subscription_state is a
      -- current-state mirror), so a combined "revenue" figure would silently
      -- omit app revenue. Labelled as such in the UI.
      'coaching_revenue_qtd_cents', (
        select coalesce(sum(greatest(t.gross_cents - t.refunded_cents, 0)), 0)
        from public.coaching_transactions t, quarter_bounds3 q
        where t.status in ('paid', 'partially_refunded')
          and t.created_at >= q.q_start and t.created_at < q.now_ts
      ),
      'coaching_revenue_prior_quarter_comparable_cents', (
        select coalesce(sum(greatest(t.gross_cents - t.refunded_cents, 0)), 0)
        from public.coaching_transactions t, quarter_bounds3 q
        where t.status in ('paid', 'partially_refunded')
          and t.created_at >= q.prior_q_start and t.created_at < q.prior_q_comparable_end
      )
    ) as payload
  ),

  -- ---------------------------------------------------------------------
  -- Daily time series over the trailing p_days window, for sparklines.
  -- ---------------------------------------------------------------------
  day_series as (
    select generate_series(
      date_trunc('day', (select win_start from bounds)),
      date_trunc('day', (select now_ts from bounds)),
      interval '1 day'
    )::date as d
  ),
  signups_by_day as (
    select date_trunc('day', p.created_at)::date as d, count(*) as n
    from public.profiles p, bounds b
    where p.created_at >= b.win_start and p.created_at < b.now_ts
    group by 1
  ),
  dau_by_day as (
    select a.activity_date as d, count(distinct a.user_id) as n
    from public.user_daily_activity a, bounds b
    where a.activity_date >= b.win_start::date and a.activity_date <= b.now_ts::date
    group by 1
  ),
  workouts_by_day as (
    select date_trunc('day', cw.completed_at)::date as d, count(*) as n
    from public.real_completed_workouts cw, bounds b
    where cw.completed_at >= b.win_start and cw.completed_at < b.now_ts
    group by 1
  ),
  series_calc as (
    select
      (
        select jsonb_agg(jsonb_build_object('label', to_char(ds.d, 'Mon DD'), 'value', coalesce(sb.n, 0)) order by ds.d)
        from day_series ds left join signups_by_day sb on sb.d = ds.d
      ) as signups_series,
      (
        select jsonb_agg(jsonb_build_object('label', to_char(ds.d, 'Mon DD'), 'value', coalesce(db.n, 0)) order by ds.d)
        from day_series ds left join dau_by_day db on db.d = ds.d
      ) as dau_series,
      (
        select jsonb_agg(jsonb_build_object('label', to_char(ds.d, 'Mon DD'), 'value', coalesce(wb.n, 0)) order by ds.d)
        from day_series ds left join workouts_by_day wb on wb.d = ds.d
      ) as workouts_series
  )

  select
    w.days,
    b.win_start,
    b.prior_start,

    uc.total_users,
    uc.prior_total_users,
    uc.new_users_window,
    uc.prior_new_users_window,

    mc.mau,
    mc.prior_mau,
    wc.wau,
    wc.prior_wau,
    dc.dau,
    dc.prior_dau,
    round(dc.dau::numeric / nullif(mc.mau, 0), 3) as dau_mau_ratio,
    round(dc.prior_dau::numeric / nullif(mc.prior_mau, 0), 3) as prior_dau_mau_ratio,
    (select d from latest_day) as latest_activity_date,

    ac.activated_users_window,
    ac.prior_activated_users_window,
    round(100.0 * ac.activated_users_window / nullif(uc.new_users_window, 0), 1) as activation_rate,
    round(100.0 * ac.prior_activated_users_window / nullif(uc.prior_new_users_window, 0), 1) as prior_activation_rate,

    pa.n as paying_app_users,
    pap.n as prior_paying_app_users,
    pc.n as paying_coaching_clients,
    pcp.n as prior_paying_coaching_clients,
    pt.n as paying_users_total,
    ptp.n as prior_paying_users_total,
    round(100.0 * pr_reg.n / nullif(uc.total_users, 0), 2) as paid_conversion_rate,
    round(100.0 * pr_reg_prior.n / nullif(uc.prior_total_users, 0), 2) as prior_paid_conversion_rate,

    round(am.cents, 2) as app_mrr_cents,
    round(cm.cents, 2) as coaching_mrr_cents,
    round(am.cents + cm.cents, 2) as mrr_cents,
    -- "Prior" MRR = current MRR minus everything that started in-window,
    -- plus everything that churned in-window — i.e. MRR as it stood at
    -- window_start, reconstructed from the same start/cancel signals used
    -- for net-new MRR below.
    round((am.cents + cm.cents) - (ams.cents + cms.cents) + (amc.cents + cmc.cents), 2) as prior_mrr_cents,
    round((am.cents + cm.cents) * 12.0, 2) as arr_cents_implied,
    round((ams.cents + cms.cents) - (amc.cents + cmc.cents), 2) as net_new_mrr_cents_window,

    cg.window_cents as coaching_gmv_window_cents,
    cg.prior_window_cents as prior_coaching_gmv_window_cents,

    wkc.window_count as workouts_window,
    wkc.prior_window_count as prior_workouts_window,
    wkc.active_users_window,
    round(
      (wkc.window_count::numeric / nullif(wkc.active_users_window, 0)) / nullif(w.days, 0) * 7.0,
      2
    ) as workouts_per_active_user_week,
    round(
      (wkc.prior_window_count::numeric / nullif(wkc.active_users_window, 0)) / nullif(w.days, 0) * 7.0,
      2
    ) as prior_workouts_per_active_user_week,

    rc.retained_week_rate,
    rc.prior_retained_week_rate,

    qc.payload as qtd,
    sc.signups_series,
    sc.dau_series,
    sc.workouts_series

  from window_days w
  cross join bounds b
  cross join user_counts uc
  cross join dau_calc dc
  cross join wau_calc wc
  cross join mau_calc mc
  cross join retention_calc rc
  cross join activation_calc ac
  cross join paying_app pa
  cross join paying_coaching pc
  cross join paying_app_prior pap
  cross join paying_coaching_prior pcp
  cross join paying_total pt
  cross join paying_total_prior ptp
  cross join paying_registered pr_reg
  cross join paying_registered_prior pr_reg_prior
  cross join app_mrr am
  cross join coaching_mrr cm
  cross join app_mrr_started ams
  cross join app_mrr_churned amc
  cross join coaching_mrr_started cms
  cross join coaching_mrr_churned cmc
  cross join coaching_gmv cg
  cross join workouts_calc wkc
  cross join qtd_calc qc
  cross join series_calc sc;
$$;

comment on function public.board_executive_metrics(int) is
  'Executive/investor-summary KPIs for the admin data board: users (total/new/MAU/WAU/DAU/stickiness), cohort activation rate, paying users + conversion, app+coaching MRR/ARR + net-new MRR, coaching GMV, workouts logged + pace per active user per week, retained-week rate, a quarter-to-date strip, and daily series for signups/DAU/workouts. Every prior_* field is the same computation over the immediately preceding window of equal length. Never throws on an empty database — see the header comment for exactly what each figure means and where it is approximated.';

revoke all on function public.board_executive_metrics(int) from public;
grant execute on function public.board_executive_metrics(int) to service_role;
