-- 226_board_all_time_window.sql
-- Raise admin board RPC window cap from 365 to 9999 days (UI "All" timeframe).
-- Safe to run after migrations 213-223. Re-applies each board RPC with the
-- updated clamp only; function bodies are otherwise unchanged.

-- from 213_board_executive.sql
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

-- from 214_board_growth.sql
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

-- from 215_board_retention.sql
create or replace function public.board_retention_metrics(p_days int default 30)
returns table (
  weekly_cohorts          jsonb,
  monthly_cohorts         jsonb,
  classic_retention       jsonb,
  first_week_behavior     jsonb,
  rolling_retention_curve jsonb,
  resurrection            jsonb,
  streak_distribution     jsonb,
  streak_survival         jsonb,
  freeze_stats            jsonb,
  power_user_bands        jsonb,
  mau_total               bigint,
  app_open_history_start  date,
  app_open_retention      jsonb,
  total_users             bigint
)
language sql
stable
as $$
  with
  -- Clamp like every other board RPC (community_growth_metrics,
  -- admin_app_version_breakdown): 1-365 days, default 30.
  window_days as (
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  now_ref as (
    select (timezone('utc', now()))::date as d
  ),
  window_bounds as (
    -- window_start..today is an inclusive p_days-wide trailing window.
    select w.days as days, nr.d as today, (nr.d - w.days + 1) as window_start
    from window_days w cross join now_ref nr
  ),

  -- ---------------------------------------------------------------------
  -- Base facts
  -- ---------------------------------------------------------------------
  signups as (
    select
      p.id as user_id,
      (p.created_at at time zone 'utc')::date as signup_date
    from public.profiles p
  ),
  real_activity_rows as (
    -- One row per qualifying (real, non-synthetic) completed_workouts row,
    -- NOT deduplicated by day — used where session frequency matters
    -- (first-week workout count, weekly session-count power bands).
    select
      cw.user_id,
      (cw.completed_at at time zone 'utc')::date as day
    from public.completed_workouts cw
    where cw.completed_at is not null
      and not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
      )
  ),
  real_activity_days as (
    -- Distinct (user_id, day) — used for every "was this user active that
    -- day/week/month" boolean check.
    select distinct user_id, day from real_activity_rows
  ),
  all_activity_days as (
    -- Tag-agnostic (streak length only — see header comment).
    select distinct
      cw.user_id,
      (cw.completed_at at time zone 'utc')::date as day
    from public.completed_workouts cw
    where cw.completed_at is not null
  ),

  -- =======================================================================
  -- 1) WEEKLY SIGNUP-COHORT RETENTION HEATMAP (W0..W11)
  -- =======================================================================
  weekly_cohort_base as (
    select
      s.user_id,
      (date_trunc('week', s.signup_date::timestamp))::date as cohort_start
    from signups s
  ),
  weekly_cohort_sizes as (
    select cohort_start, count(*)::bigint as cohort_size
    from weekly_cohort_base
    group by cohort_start
  ),
  weekly_cohort_recent as (
    -- Cohorts inside the requested trailing window, newest first, capped so
    -- the payload stays sane regardless of how large p_days is.
    select wcs.cohort_start, wcs.cohort_size
    from weekly_cohort_sizes wcs
    cross join window_bounds wb
    where wcs.cohort_start >= (wb.today - wb.days)
    order by wcs.cohort_start desc
    limit 30
  ),
  weekly_cohort_weeks as (
    select wcr.cohort_start, wcr.cohort_size, gs.week_offset
    from weekly_cohort_recent wcr
    cross join generate_series(0, 11) as gs(week_offset)
  ),
  user_activity_weeks as (
    select
      wcb.cohort_start,
      rad.user_id,
      floor((rad.day - wcb.cohort_start) / 7.0)::int as week_offset
    from real_activity_days rad
    join weekly_cohort_base wcb on wcb.user_id = rad.user_id
    where rad.day >= wcb.cohort_start
  ),
  weekly_active_counts as (
    select cohort_start, week_offset, count(distinct user_id) as active_users
    from user_activity_weeks
    where week_offset between 0 and 11
    group by cohort_start, week_offset
  ),
  weekly_cohort_grid as (
    select
      wcw.cohort_start,
      wcw.cohort_size,
      jsonb_agg(
        case
          -- Period hasn't fully elapsed yet -> null cell, never 0%.
          when (wcw.cohort_start + (wcw.week_offset * 7 + 6)) > nr.d then 'null'::jsonb
          else to_jsonb(round(100.0 * coalesce(wac.active_users, 0) / nullif(wcw.cohort_size, 0), 1))
        end
        order by wcw.week_offset
      ) as period_values
    from weekly_cohort_weeks wcw
    cross join now_ref nr
    left join weekly_active_counts wac
      on wac.cohort_start = wcw.cohort_start and wac.week_offset = wcw.week_offset
    group by wcw.cohort_start, wcw.cohort_size
  ),
  weekly_cohort_json as (
    select jsonb_agg(
      jsonb_build_object(
        'cohort_label', to_char(cohort_start, 'Mon DD'),
        'cohort_start', cohort_start,
        'cohort_size', cohort_size,
        'values', period_values
      )
      order by cohort_start desc
    ) as arr
    from weekly_cohort_grid
  ),

  -- =======================================================================
  -- 2) MONTHLY SIGNUP-COHORT RETENTION HEATMAP (M0..M5)
  -- =======================================================================
  monthly_cohort_base as (
    select
      s.user_id,
      (date_trunc('month', s.signup_date::timestamp))::date as cohort_start
    from signups s
  ),
  monthly_cohort_sizes as (
    select cohort_start, count(*)::bigint as cohort_size
    from monthly_cohort_base
    group by cohort_start
  ),
  monthly_cohort_recent as (
    select mcs.cohort_start, mcs.cohort_size
    from monthly_cohort_sizes mcs
    cross join window_bounds wb
    where mcs.cohort_start >= (wb.today - wb.days)
    order by mcs.cohort_start desc
    limit 12
  ),
  monthly_cohort_months as (
    select mcr.cohort_start, mcr.cohort_size, gs.month_offset
    from monthly_cohort_recent mcr
    cross join generate_series(0, 5) as gs(month_offset)
  ),
  user_activity_months as (
    select
      mcb.cohort_start,
      rad.user_id,
      (
        (date_part('year', rad.day)::int - date_part('year', mcb.cohort_start)::int) * 12
        + (date_part('month', rad.day)::int - date_part('month', mcb.cohort_start)::int)
      ) as month_offset
    from real_activity_days rad
    join monthly_cohort_base mcb on mcb.user_id = rad.user_id
    where rad.day >= mcb.cohort_start
  ),
  monthly_active_counts as (
    select cohort_start, month_offset, count(distinct user_id) as active_users
    from user_activity_months
    where month_offset between 0 and 5
    group by cohort_start, month_offset
  ),
  monthly_cohort_grid as (
    select
      mcm.cohort_start,
      mcm.cohort_size,
      jsonb_agg(
        case
          when ((mcm.cohort_start + make_interval(months => mcm.month_offset + 1))::date - 1) > nr.d
            then 'null'::jsonb
          else to_jsonb(round(100.0 * coalesce(mac.active_users, 0) / nullif(mcm.cohort_size, 0), 1))
        end
        order by mcm.month_offset
      ) as period_values
    from monthly_cohort_months mcm
    cross join now_ref nr
    left join monthly_active_counts mac
      on mac.cohort_start = mcm.cohort_start and mac.month_offset = mcm.month_offset
    group by mcm.cohort_start, mcm.cohort_size
  ),
  monthly_cohort_json as (
    select jsonb_agg(
      jsonb_build_object(
        'cohort_label', to_char(cohort_start, 'Mon YYYY'),
        'cohort_start', cohort_start,
        'cohort_size', cohort_size,
        'values', period_values
      )
      order by cohort_start desc
    ) as arr
    from monthly_cohort_grid
  ),

  -- =======================================================================
  -- 3) CLASSIC Dx RETENTION (D1/D7/D14/D30/D60/D90), current vs prior cohort
  --    window (each p_days wide) so the UI can show a Kpi + delta.
  -- =======================================================================
  classic_defs (dx) as (
    values (1), (7), (14), (30), (60), (90)
  ),
  classic_windows as (
    select
      cd.dx,
      (wb.today - cd.dx - wb.days + 1) as current_start,
      (wb.today - cd.dx) as current_end,
      (wb.today - cd.dx - 2 * wb.days + 1) as prior_start,
      (wb.today - cd.dx - wb.days) as prior_end
    from classic_defs cd
    cross join window_bounds wb
  ),
  classic_membership as (
    -- prior_start..current_end is contiguous (prior_end = current_start - 1)
    -- so one join covers both buckets.
    select
      cw.dx,
      s.user_id,
      s.signup_date,
      case
        when s.signup_date between cw.current_start and cw.current_end then 'current'
        when s.signup_date between cw.prior_start and cw.prior_end then 'prior'
      end as bucket
    from classic_windows cw
    join signups s on s.signup_date between cw.prior_start and cw.current_end
  ),
  classic_current as (
    select
      cm.dx,
      count(*) as cohort_size,
      count(*) filter (
        where exists (
          select 1 from real_activity_days rad
          where rad.user_id = cm.user_id and rad.day = cm.signup_date + cm.dx
        )
      ) as retained
    from classic_membership cm
    where cm.bucket = 'current'
    group by cm.dx
  ),
  classic_prior as (
    select
      cm.dx,
      count(*) as cohort_size,
      count(*) filter (
        where exists (
          select 1 from real_activity_days rad
          where rad.user_id = cm.user_id and rad.day = cm.signup_date + cm.dx
        )
      ) as retained
    from classic_membership cm
    where cm.bucket = 'prior'
    group by cm.dx
  ),
  classic_json as (
    select jsonb_object_agg(
      'd' || cd.dx,
      jsonb_build_object(
        'current_pct',
          case when coalesce(cc.cohort_size, 0) = 0 then null
               else round(100.0 * cc.retained / cc.cohort_size, 1) end,
        'current_cohort_size', coalesce(cc.cohort_size, 0),
        'prior_pct',
          case when coalesce(cp.cohort_size, 0) = 0 then null
               else round(100.0 * cp.retained / cp.cohort_size, 1) end,
        'prior_cohort_size', coalesce(cp.cohort_size, 0)
      )
    ) as obj
    from classic_defs cd
    left join classic_current cc on cc.dx = cd.dx
    left join classic_prior cp on cp.dx = cd.dx
  ),

  -- =======================================================================
  -- 4) RETENTION BY FIRST-WEEK BEHAVIOUR ("aha moment"): bucket by workouts
  --    logged in week 1 (days 0-6 after signup), show W4 (days 28-34)
  --    retention per bucket. Not windowed by p_days — needs the full,
  --    matured user base (signup >= 35 days ago) to have anything to show.
  -- =======================================================================
  week1_counts as (
    select
      s.user_id,
      s.signup_date,
      count(rar.day) as week1_workouts
    from signups s
    cross join window_bounds wb
    left join real_activity_rows rar
      on rar.user_id = s.user_id and rar.day between s.signup_date and s.signup_date + 6
    where s.signup_date <= wb.today - 34
    group by s.user_id, s.signup_date
  ),
  week1_bucket as (
    select
      user_id,
      signup_date,
      case
        when week1_workouts = 0 then '0'
        when week1_workouts = 1 then '1'
        when week1_workouts = 2 then '2'
        else '3+'
      end as bucket
    from week1_counts
  ),
  w4_activity as (
    select
      wb1.bucket,
      wb1.user_id,
      exists (
        select 1 from real_activity_days rad
        where rad.user_id = wb1.user_id
          and rad.day between wb1.signup_date + 28 and wb1.signup_date + 34
      ) as active_w4
    from week1_bucket wb1
  ),
  first_week_agg as (
    select bucket, count(*) as cohort_size, count(*) filter (where active_w4) as retained
    from w4_activity
    group by bucket
  ),
  first_week_json as (
    select jsonb_agg(
      jsonb_build_object(
        'workouts_bucket', b.bucket,
        'cohort_size', coalesce(fwa.cohort_size, 0),
        'w4_retention_pct',
          case when coalesce(fwa.cohort_size, 0) = 0 then null
               else round(100.0 * fwa.retained / fwa.cohort_size, 1) end
      )
      order by array_position(array['0', '1', '2', '3+'], b.bucket)
    ) as arr
    from (values ('0'), ('1'), ('2'), ('3+')) as b(bucket)
    left join first_week_agg fwa on fwa.bucket = b.bucket
  ),

  -- =======================================================================
  -- 5) ROLLING / UNBOUNDED RETENTION CURVE: share of ALL users (regardless
  --    of signup date) still active N weeks after their OWN signup date.
  --    Not windowed by p_days for the same reason as (4).
  -- =======================================================================
  rolling_weeks as (
    select gs as week_offset from generate_series(0, 11) as gs
  ),
  user_signup_week_offsets as (
    select distinct
      s.user_id,
      floor((rad.day - s.signup_date) / 7.0)::int as week_offset
    from real_activity_days rad
    join signups s on s.user_id = rad.user_id
    where rad.day >= s.signup_date
  ),
  rolling_eligible_counts as (
    select rw.week_offset, count(*) as eligible_users
    from rolling_weeks rw
    cross join window_bounds wb
    join signups s on s.signup_date <= wb.today - (rw.week_offset * 7 + 6)
    group by rw.week_offset
  ),
  rolling_active_counts as (
    select week_offset, count(distinct user_id) as active_users
    from user_signup_week_offsets
    where week_offset between 0 and 11
    group by week_offset
  ),
  rolling_json as (
    select jsonb_agg(
      jsonb_build_object(
        'week', rw.week_offset,
        'pct',
          case when coalesce(rec.eligible_users, 0) = 0 then null
               else round(100.0 * coalesce(rac.active_users, 0) / rec.eligible_users, 1) end,
        'cohort_size', coalesce(rec.eligible_users, 0)
      )
      order by rw.week_offset
    ) as arr
    from rolling_weeks rw
    left join rolling_eligible_counts rec on rec.week_offset = rw.week_offset
    left join rolling_active_counts rac on rac.week_offset = rw.week_offset
  ),

  -- =======================================================================
  -- 6) RESURRECTION: users dormant (>=28d since their last qualifying
  --    activity, measured as of the start of the trailing p_days window)
  --    who logged >=1 qualifying activity inside the window.
  -- =======================================================================
  last_active_before_window as (
    select rad.user_id, max(rad.day) as last_active_before
    from real_activity_days rad
    cross join window_bounds wb
    where rad.day < wb.window_start
    group by rad.user_id
  ),
  resurrection_flags as (
    select
      s.user_id,
      (
        lab.last_active_before is not null
        and (wb.window_start - lab.last_active_before) >= 28
      ) as is_dormant
    from signups s
    cross join window_bounds wb
    left join last_active_before_window lab on lab.user_id = s.user_id
  ),
  resurrection_active_in_window as (
    select distinct rad.user_id
    from real_activity_days rad
    cross join window_bounds wb
    where rad.day >= wb.window_start and rad.day <= wb.today
  ),
  resurrection_stats as (
    select
      count(*) filter (where rf.is_dormant) as dormant_users,
      count(*) filter (where rf.is_dormant and raiw.user_id is not null) as resurrected_users
    from resurrection_flags rf
    left join resurrection_active_in_window raiw on raiw.user_id = rf.user_id
  ),

  -- =======================================================================
  -- 7) STREAK SURVIVAL (tag-agnostic — see header comment) + freeze stats.
  -- =======================================================================
  streak_islands as (
    select
      aad.user_id,
      aad.day,
      aad.day - (row_number() over (partition by aad.user_id order by aad.day))::integer as island_key
    from all_activity_days aad
  ),
  streak_runs as (
    select user_id, count(*)::int as length_days, max(day) as last_day
    from streak_islands
    group by user_id, island_key
  ),
  streak_per_user as (
    select
      user_id,
      coalesce(
        max(length_days) filter (where last_day >= (select d from now_ref) - 1),
        0
      ) as current_streak_days,
      max(length_days) as longest_streak_days
    from streak_runs
    group by user_id
  ),
  streak_bucketed as (
    select
      case
        when current_streak_days = 0 then '0'
        when current_streak_days between 1 and 2 then '1-2'
        when current_streak_days between 3 and 6 then '3-6'
        when current_streak_days between 7 and 13 then '7-13'
        when current_streak_days between 14 and 29 then '14-29'
        when current_streak_days between 30 and 59 then '30-59'
        else '60+'
      end as bucket
    from streak_per_user
  ),
  streak_distribution_agg as (
    select bucket, count(*) as cnt from streak_bucketed group by bucket
  ),
  streak_distribution_json as (
    select jsonb_agg(
      jsonb_build_object('bucket', b.bucket, 'count', coalesce(sda.cnt, 0))
      order by array_position(array['0', '1-2', '3-6', '7-13', '14-29', '30-59', '60+'], b.bucket)
    ) as arr
    from (values ('0'), ('1-2'), ('3-6'), ('7-13'), ('14-29'), ('30-59'), ('60+')) as b(bucket)
    left join streak_distribution_agg sda on sda.bucket = b.bucket
  ),
  streak_survival_stats as (
    -- "Survival past N days" = share of users who ever built a streak
    -- (longest_streak_days >= 1) whose longest streak reached at least N
    -- days. longest_streak_days is the best available proxy for "did a
    -- streak survive to day N" — there is no separate streak-started event
    -- log to measure this more directly.
    select
      count(*) filter (where longest_streak_days >= 1) as users_with_streak,
      count(*) filter (where longest_streak_days >= 7) as survived_7,
      count(*) filter (where longest_streak_days >= 14) as survived_14,
      count(*) filter (where longest_streak_days >= 30) as survived_30
    from streak_per_user
  ),
  freeze_stats as (
    -- "How often streak freezes save a streak": consumption_rate_pct is the
    -- share of ALL earned freezes (lifetime ledger) that have been spent;
    -- consumed_in_window is the trailing-p_days count for the Kpi sub-line.
    select
      count(*) as earned_total,
      count(*) filter (where consumed_at is not null) as consumed_total,
      count(*) filter (
        where consumed_at is not null
          and consumed_at >= (timezone('utc', now()) - make_interval(days => wb.days))
      ) as consumed_in_window
    from public.profile_streak_freezes
    cross join window_bounds wb
  ),
  freeze_json as (
    select jsonb_build_object(
      'earned_total', coalesce(fs.earned_total, 0),
      'consumed_total', coalesce(fs.consumed_total, 0),
      'consumed_in_window', coalesce(fs.consumed_in_window, 0),
      'consumption_rate_pct',
        case when coalesce(fs.earned_total, 0) = 0 then null
             else round(100.0 * fs.consumed_total / fs.earned_total, 1) end
    ) as obj
    from freeze_stats fs
  ),

  -- =======================================================================
  -- 8) POWER-USER / ENGAGEMENT-DEPTH BANDS. MAU is trailing 30 days, fixed
  --    (independent of p_days, matching community_growth_metrics' MAU
  --    convention). Bands count qualifying workouts LOGGED in the trailing
  --    7 days per MAU user (not distinct days — a user can log more than
  --    one session a day, which is why "8+" is a reachable band and not a
  --    wasted one).
  -- =======================================================================
  mau_users as (
    select distinct rad.user_id
    from real_activity_days rad
    cross join now_ref nr
    where rad.day >= nr.d - 29 and rad.day <= nr.d
  ),
  mau_count as (
    select count(*) as mau_total from mau_users
  ),
  week_session_counts as (
    select
      mu.user_id,
      count(rar.day) as sessions_7d
    from mau_users mu
    cross join now_ref nr
    left join real_activity_rows rar
      on rar.user_id = mu.user_id and rar.day between nr.d - 6 and nr.d
    group by mu.user_id
  ),
  power_bucketed as (
    select
      case
        when sessions_7d = 0 then '0'
        when sessions_7d = 1 then '1'
        when sessions_7d between 2 and 3 then '2-3'
        when sessions_7d between 4 and 7 then '4-7'
        else '8+'
      end as band
    from week_session_counts
  ),
  power_agg as (
    select band, count(*) as cnt from power_bucketed group by band
  ),
  power_json as (
    select jsonb_agg(
      jsonb_build_object(
        'band', b.band,
        'users', coalesce(pa.cnt, 0),
        'share_pct',
          case when (select mau_total from mau_count) = 0 then null
               else round(100.0 * coalesce(pa.cnt, 0) / (select mau_total from mau_count), 1) end
      )
      order by array_position(array['0', '1', '2-3', '4-7', '8+'], b.band)
    ) as arr
    from (values ('0'), ('1'), ('2-3'), ('4-7'), ('8+')) as b(band)
    left join power_agg pa on pa.band = b.band
  ),

  -- =======================================================================
  -- 9) APP-OPEN RETENTION (secondary signal) — see header comment. Only
  --    computed for the cohort of users who signed up on/after
  --    min(activity_date), so the denominator is never unfairly inflated by
  --    users this table simply never had a chance to see.
  -- =======================================================================
  app_open_history as (
    select min(activity_date) as history_start from public.user_daily_activity
  ),
  app_open_signups as (
    select s.user_id, s.signup_date
    from signups s
    cross join app_open_history h
    where h.history_start is not null and s.signup_date >= h.history_start
  ),
  app_open_activity_days as (
    select distinct user_id, activity_date as day from public.user_daily_activity
  ),
  app_open_defs (dx) as (
    values (1), (7), (30)
  ),
  app_open_cohort as (
    select ad.dx, aos.user_id, aos.signup_date
    from app_open_defs ad
    cross join app_open_signups aos
    cross join now_ref nr
    where aos.signup_date <= nr.d - ad.dx
  ),
  app_open_retained as (
    select
      aoc.dx,
      count(*) as cohort_size,
      count(*) filter (
        where exists (
          select 1 from app_open_activity_days aad
          where aad.user_id = aoc.user_id and aad.day = aoc.signup_date + aoc.dx
        )
      ) as retained
    from app_open_cohort aoc
    group by aoc.dx
  ),
  app_open_json as (
    select jsonb_object_agg(
      'd' || ad.dx,
      jsonb_build_object(
        'pct',
          case when coalesce(aor.cohort_size, 0) = 0 then null
               else round(100.0 * aor.retained / aor.cohort_size, 1) end,
        'cohort_size', coalesce(aor.cohort_size, 0)
      )
    ) as obj
    from app_open_defs ad
    left join app_open_retained aor on aor.dx = ad.dx
  )

  select
    coalesce((select arr from weekly_cohort_json), '[]'::jsonb) as weekly_cohorts,
    coalesce((select arr from monthly_cohort_json), '[]'::jsonb) as monthly_cohorts,
    coalesce((select obj from classic_json), '{}'::jsonb) as classic_retention,
    coalesce((select arr from first_week_json), '[]'::jsonb) as first_week_behavior,
    coalesce((select arr from rolling_json), '[]'::jsonb) as rolling_retention_curve,
    jsonb_build_object(
      'dormant_users', coalesce((select dormant_users from resurrection_stats), 0),
      'resurrected_users', coalesce((select resurrected_users from resurrection_stats), 0),
      'resurrection_rate_pct',
        case when coalesce((select dormant_users from resurrection_stats), 0) = 0 then null
             else round(
               100.0 * (select resurrected_users from resurrection_stats)
                 / (select dormant_users from resurrection_stats),
               1
             ) end
    ) as resurrection,
    coalesce((select arr from streak_distribution_json), '[]'::jsonb) as streak_distribution,
    jsonb_build_object(
      'users_with_streak', coalesce((select users_with_streak from streak_survival_stats), 0),
      'survival_7d_pct',
        case when coalesce((select users_with_streak from streak_survival_stats), 0) = 0 then null
             else round(100.0 * (select survived_7 from streak_survival_stats)
               / (select users_with_streak from streak_survival_stats), 1) end,
      'survival_14d_pct',
        case when coalesce((select users_with_streak from streak_survival_stats), 0) = 0 then null
             else round(100.0 * (select survived_14 from streak_survival_stats)
               / (select users_with_streak from streak_survival_stats), 1) end,
      'survival_30d_pct',
        case when coalesce((select users_with_streak from streak_survival_stats), 0) = 0 then null
             else round(100.0 * (select survived_30 from streak_survival_stats)
               / (select users_with_streak from streak_survival_stats), 1) end
    ) as streak_survival,
    coalesce(
      (select obj from freeze_json),
      jsonb_build_object(
        'earned_total', 0, 'consumed_total', 0, 'consumed_in_window', 0, 'consumption_rate_pct', null
      )
    ) as freeze_stats,
    coalesce((select arr from power_json), '[]'::jsonb) as power_user_bands,
    coalesce((select mau_total from mau_count), 0) as mau_total,
    (select history_start from app_open_history) as app_open_history_start,
    coalesce((select obj from app_open_json), '{}'::jsonb) as app_open_retention,
    (select count(*) from signups) as total_users
  from window_days;
$$;

-- from 216_board_churn.sql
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

-- from 217_board_screens.sql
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

-- from 218_board_engagement.sql
create or replace function public.board_engagement_metrics(p_days int default 30)
returns jsonb
language sql
stable
as $$
  with window_days as (
    -- Same clamp idiom as community_growth_metrics: 1-365 days, default 30.
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      w.days as days,
      timezone('utc', now()) - make_interval(days => w.days) as cur_start,
      timezone('utc', now()) as cur_end,
      timezone('utc', now()) - make_interval(days => w.days * 2) as prior_start
    from window_days w
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- completed_workouts, tagged real vs synthetic (rest_day / streak_freeze /
  -- admin_streak_restore backfill rows). See 211_streak_freeze.sql's header:
  -- these three tags/workout_types are the live exclusion list used
  -- elsewhere (rest_day_streak.is_real_workout_row). Streak-length math
  -- deliberately does NOT apply this filter (see the streak CTEs below) —
  -- 211's own comment says streak islands are filled by ANY completed_at
  -- row, tag-agnostic.
  -- ─────────────────────────────────────────────────────────────────────
  cw as (
    select
      cw.id,
      cw.user_id,
      cw.completed_at,
      cw.started_at,
      cw.average_rest_seconds,
      coalesce(jsonb_array_length(cw.exercises), 0) as exercise_count,
      not (
        coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
        or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
      ) as is_real
    from public.completed_workouts cw
  ),
  cw_cur as (
    select * from cw, bounds b where cw.completed_at >= b.cur_start and cw.completed_at < b.cur_end and cw.is_real
  ),
  cw_prior as (
    select * from cw, bounds b where cw.completed_at >= b.prior_start and cw.completed_at < b.cur_start and cw.is_real
  ),

  -- ─── headline: volume ───────────────────────────────────────────────
  workouts_total as (select count(*)::bigint as n from cw_cur),
  prior_workouts_total as (select count(*)::bigint as n from cw_prior),
  active_loggers as (select count(distinct user_id)::bigint as n from cw_cur),
  prior_active_loggers as (select count(distinct user_id)::bigint as n from cw_prior),

  -- ─── daily volume series (oldest -> newest), real workouts only ────
  daily_series as (
    select
      (cw_cur.completed_at at time zone 'utc')::date as day,
      count(*)::bigint as n
    from cw_cur
    group by 1
  ),
  daily_series_json as (
    select coalesce(jsonb_agg(jsonb_build_object('label', to_char(day, 'YYYY-MM-DD'), 'value', n) order by day), '[]'::jsonb) as series
    from daily_series
  ),

  -- ─── workouts-per-user distribution in window ──────────────────────
  -- "0" bucket = users the app saw active in-window (user_app_activity,
  -- 194_user_app_activity.sql — same last_seen_at >= window-start idiom
  -- admin_app_version_breakdown uses) who logged zero real workouts.
  per_user_counts as (
    select user_id, count(*)::bigint as n
    from cw_cur
    group by user_id
  ),
  active_app_users as (
    select distinct a.user_id
    from public.user_app_activity a, bounds b
    where a.last_seen_at >= b.cur_start
  ),
  zero_bucket as (
    select count(*)::bigint as n
    from active_app_users u
    where not exists (select 1 from per_user_counts p where p.user_id = u.user_id)
  ),
  distribution_json as (
    select jsonb_build_array(
      jsonb_build_object('label', '0 workouts', 'value', coalesce((select n from zero_bucket), 0)),
      jsonb_build_object('label', '1-3', 'value', coalesce((select count(*) from per_user_counts where n between 1 and 3), 0)),
      jsonb_build_object('label', '4-8', 'value', coalesce((select count(*) from per_user_counts where n between 4 and 8), 0)),
      jsonb_build_object('label', '9-15', 'value', coalesce((select count(*) from per_user_counts where n between 9 and 15), 0)),
      jsonb_build_object('label', '16+', 'value', coalesce((select count(*) from per_user_counts where n >= 16), 0))
    ) as buckets
  ),

  -- ─── session quality: duration, sets, exercises, rest, volume ──────
  durations as (
    select extract(epoch from (completed_at - started_at))::numeric as secs
    from cw_cur
    where started_at is not null and completed_at > started_at
  ),
  durations_prior as (
    select extract(epoch from (completed_at - started_at))::numeric as secs
    from cw_prior
    where started_at is not null and completed_at > started_at
  ),
  -- lift_set_logs.recorded_at is stamped from completed_workouts.completed_at
  -- for every set in a workout (see the propagation trigger in
  -- 018_lift_set_logs.sql) — it is NOT a per-set timestamp, so true
  -- inter-set rest cannot be derived from it. average_rest_seconds
  -- (client-recorded during the session) is the only real signal.
  rest_seconds as (
    select average_rest_seconds::numeric as secs
    from cw_cur
    where average_rest_seconds is not null
  ),
  sets_per_workout as (
    select l.completed_workout_id, count(*)::bigint as n
    from public.lift_set_logs l
    join cw_cur on cw_cur.id = l.completed_workout_id
    group by l.completed_workout_id
  ),
  total_sets as (select coalesce(sum(n), 0)::bigint as n from sets_per_workout),
  total_sets_prior as (
    select count(*)::bigint as n
    from public.lift_set_logs l
    join cw_prior on cw_prior.id = l.completed_workout_id
  ),
  volume as (
    select coalesce(sum(l.weight_lbs * l.reps), 0)::numeric as lbs
    from public.lift_set_logs l
    join cw_cur on cw_cur.id = l.completed_workout_id
    where l.weight_lbs is not null and l.reps is not null
  ),
  volume_prior as (
    select coalesce(sum(l.weight_lbs * l.reps), 0)::numeric as lbs
    from public.lift_set_logs l
    join cw_prior on cw_prior.id = l.completed_workout_id
    where l.weight_lbs is not null and l.reps is not null
  ),

  -- ─── live gauge: workouts in progress right now (not window-scoped) ─
  live_sessions as (
    select count(*)::bigint as n
    from public.active_workout_sessions aws
    where aws.last_seen_at >= timezone('utc', now()) - interval '20 minutes'
  ),

  -- ─── workout sourcing mix (creation channel, not completion channel:
  --     see the header comment — completed_workouts carries no FK back to
  --     saved_workouts/scheduled_workouts/library_workouts, so we can only
  --     describe how *saved* workouts got created, not which ones were
  --     later actually trained). badge_label buckets verified against the
  --     three call sites that set it: csv_imports.py sets exactly
  --     'Imported'; coaching_program_schedule.py sets the coaching badge;
  --     member_workout_clone.py sets 'Shared'. Everything else (including
  --     ordinary "save this scraped video as a workout") leaves badge_label
  --     as whatever free text the client sent or null — bucketed as
  --     "Saved (video/library)".
  -- ─────────────────────────────────────────────────────────────────────
  saved_cur as (
    select sw.id, sw.badge_label
    from public.saved_workouts sw, bounds b
    where sw.created_at >= b.cur_start and sw.created_at < b.cur_end
  ),
  sourcing_json as (
    select coalesce(jsonb_agg(entry order by (entry->>'value')::bigint desc), '[]'::jsonb) as mix
    from (
      select jsonb_build_object('label', 'CSV/app import', 'value', count(*)::bigint) as entry
      from saved_cur where badge_label = 'Imported'
      having count(*) > 0
      union all
      select jsonb_build_object('label', 'Coach-assigned', 'value', count(*)::bigint)
      from saved_cur where badge_label ilike '%coaching%'
      having count(*) > 0
      union all
      select jsonb_build_object('label', 'Shared/cloned', 'value', count(*)::bigint)
      from saved_cur where badge_label = 'Shared'
      having count(*) > 0
      union all
      select jsonb_build_object('label', 'Saved (video/library)', 'value', count(*)::bigint)
      from saved_cur where badge_label is distinct from 'Imported'
        and coalesce(badge_label ilike '%coaching%', false) is not true
        and badge_label is distinct from 'Shared'
      having count(*) > 0
    ) t(entry)
  ),

  -- ─── scheduled workouts: created + adherence in window (by scheduled_for
  --     date landing in-window, since scheduling happens ahead of the date)
  -- ─────────────────────────────────────────────────────────────────────
  scheduled_cur as (
    select sw.status
    from public.scheduled_workouts sw, bounds b
    where sw.scheduled_for >= b.cur_start::date and sw.scheduled_for < b.cur_end::date
  ),
  scheduled_agg as (
    select
      count(*)::bigint as total,
      count(*) filter (where status = 'completed')::bigint as completed,
      count(*) filter (where status = 'cancelled')::bigint as cancelled
    from scheduled_cur
  ),

  -- ─── streaks ────────────────────────────────────────────────────────
  -- Mirrors public.streak_leaderboard's island logic exactly
  -- (090_active_workout_sessions.sql) — tag-agnostic on purpose, per
  -- 211_streak_freeze.sql's header comment.
  workout_days as (
    select distinct user_id, (completed_at at time zone 'utc')::date as day
    from public.completed_workouts
    where completed_at is not null
  ),
  islands as (
    select
      user_id, day,
      day - (row_number() over (partition by user_id order by day))::integer as island_key
    from workout_days
  ),
  runs as (
    select user_id, count(*)::integer as length_days, max(day) as last_day
    from islands
    group by user_id, island_key
  ),
  per_user_streaks as (
    select
      user_id,
      coalesce(max(length_days) filter (where last_day >= (now() at time zone 'utc')::date - 1), 0) as current_streak_days,
      max(length_days) as longest_streak_days
    from runs
    group by user_id
  ),
  streak_summary as (
    select
      count(*)::bigint as eligible_users,
      count(*) filter (where current_streak_days >= 1)::bigint as active_streak_users,
      coalesce(max(longest_streak_days), 0)::bigint as longest_streak_days_max
    from per_user_streaks
  ),
  streak_distribution_json as (
    select jsonb_build_array(
      jsonb_build_object('label', '0 days', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days = 0), 0)),
      jsonb_build_object('label', '1-2', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 1 and 2), 0)),
      jsonb_build_object('label', '3-6', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 3 and 6), 0)),
      jsonb_build_object('label', '7-13', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 7 and 13), 0)),
      jsonb_build_object('label', '14-29', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days between 14 and 29), 0)),
      jsonb_build_object('label', '30+', 'value', coalesce((select count(*) from per_user_streaks where current_streak_days >= 30), 0))
    ) as buckets
  ),
  freezes_cur as (
    select f.earned_at, f.consumed_at
    from public.profile_streak_freezes f, bounds b
    where (f.earned_at >= b.cur_start and f.earned_at < b.cur_end)
       or (f.consumed_at >= b.cur_start and f.consumed_at < b.cur_end)
  ),
  freeze_agg as (
    select
      count(*) filter (where earned_at is not null and earned_at >= (select cur_start from bounds) and earned_at < (select cur_end from bounds))::bigint as earned_in_window,
      count(*) filter (where consumed_at is not null and consumed_at >= (select cur_start from bounds) and consumed_at < (select cur_end from bounds))::bigint as consumed_in_window
    from freezes_cur
  ),
  freeze_balance as (
    select count(*)::bigint as n from public.profile_streak_freezes where consumed_at is null
  ),
  rest_days_actual as (
    -- Recount directly against completed_workouts (not cw_cur, which excludes
    -- these rows by design) for the rest-day-specific figure.
    select count(*)::bigint as n
    from public.completed_workouts cw, bounds b
    where cw.completed_at >= b.cur_start and cw.completed_at < b.cur_end
      and coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day']
  ),

  -- ─── cardio ─────────────────────────────────────────────────────────
  cardio_cur as (
    select ucl.*
    from public.user_cardio_logs ucl, bounds b
    where ucl.created_at >= b.cur_start and ucl.created_at < b.cur_end
  ),
  cardio_prior as (
    select count(*)::bigint as n
    from public.user_cardio_logs ucl, bounds b
    where ucl.created_at >= b.prior_start and ucl.created_at < b.cur_start
  ),
  cardio_agg as (
    select
      count(*)::bigint as sessions_total,
      count(*) filter (where route is not null)::bigint as gps_sessions,
      count(*) filter (where route is null)::bigint as quicklog_sessions,
      coalesce(sum(duration_min), 0)::bigint as total_duration_min,
      coalesce(sum(
        case
          when distance is null then 0
          when distance_unit = 'km' then distance * 0.621371
          else distance
        end
      ), 0)::numeric as total_distance_mi
    from cardio_cur
  ),

  -- ─── progress-tracking adoption + retention correlation ────────────
  bw_cur as (select distinct user_id from public.body_weight_entries e, bounds b where e.recorded_at >= b.cur_start and e.recorded_at < b.cur_end),
  waist_cur as (select distinct user_id from public.body_waist_entries e, bounds b where e.recorded_at >= b.cur_start and e.recorded_at < b.cur_end),
  checkin_cur as (
    select u.user_id
    from bounds b
    cross join lateral public._board_daily_checkin_user_ids(b.cur_start, b.cur_end) u
  ),
  tracking_agg as (
    select
      (select count(*) from bw_cur)::bigint as bw_users,
      (select count(*) from waist_cur)::bigint as waist_users,
      (select count(*) from checkin_cur)::bigint as checkin_users
  ),
  -- Retention correlation (correlation, not causation — labelled as such in
  -- the UI): among users who trained in the PRIOR window, split by whether
  -- they logged any of body-weight / waist / check-in during that same
  -- prior window, what share also trained in the CURRENT window?
  trackers_prior as (
    select distinct user_id from public.body_weight_entries e, bounds b where e.recorded_at >= b.prior_start and e.recorded_at < b.cur_start
    union
    select distinct user_id from public.body_waist_entries e, bounds b where e.recorded_at >= b.prior_start and e.recorded_at < b.cur_start
    union
    select u.user_id
    from bounds b
    cross join lateral public._board_daily_checkin_user_ids(b.prior_start, b.cur_start) u
  ),
  active_prior_users as (select distinct user_id from cw_prior),
  active_cur_users as (select distinct user_id from cw_cur),
  tracker_cohort as (select user_id from active_prior_users where user_id in (select user_id from trackers_prior)),
  non_tracker_cohort as (select user_id from active_prior_users where user_id not in (select user_id from trackers_prior)),
  retention_correlation as (
    select
      (select count(*) from tracker_cohort)::bigint as tracker_cohort_n,
      (select count(*) from tracker_cohort where user_id in (select user_id from active_cur_users))::bigint as tracker_retained_n,
      (select count(*) from non_tracker_cohort)::bigint as non_tracker_cohort_n,
      (select count(*) from non_tracker_cohort where user_id in (select user_id from active_cur_users))::bigint as non_tracker_retained_n
  ),

  -- ─── exercise catalogue reality ─────────────────────────────────────
  top_exercises_json as (
    select coalesce(jsonb_agg(jsonb_build_object('label', exercise_name, 'value', n) order by n desc), '[]'::jsonb) as list
    from (
      select l.exercise_name, count(*)::bigint as n
      from public.lift_set_logs l
      join cw_cur on cw_cur.id = l.completed_workout_id
      group by l.exercise_name
      order by n desc
      limit 12
    ) t
  ),
  unmatched_cur as (
    select *
    from public.unmatched_exercise_queries q, bounds b
    where q.last_seen_at >= b.cur_start and q.last_seen_at < b.cur_end
  ),
  unmatched_agg as (
    select count(*)::bigint as queries_seen from unmatched_cur
  ),
  -- occurrence_count is a lifetime-cumulative counter (upserted on every hit
  -- since the row was created, per 041_exercise_resolver.sql's
  -- upsert_unmatched_query), NOT window-scoped — used here only as a
  -- ranking weight for "what's missing from the catalogue right now", not
  -- summed into a window total.
  top_unmatched_json as (
    select coalesce(jsonb_agg(jsonb_build_object('label', query, 'value', occurrence_count) order by occurrence_count desc), '[]'::jsonb) as list
    from (
      select query, occurrence_count
      from unmatched_cur
      where reviewed_at is null
      order by occurrence_count desc
      limit 12
    ) t
  ),
  suggestions_cur as (
    select count(*)::bigint as n
    from public.exercise_suggestions s, bounds b
    where s.created_at >= b.cur_start and s.created_at < b.cur_end
  ),

  -- ─── PRs: a set is a PR when its weight beats every earlier logged
  --     weight for that (user, exercise) pair. There is no PR event table;
  --     this is derived live from lift_set_logs via a running max. Scoped
  --     to weighted lifts (weight_lbs not null) — bodyweight rep PRs are a
  --     real signal too but would need a second running-max on reps;
  --     omitted for scope.
  -- ─────────────────────────────────────────────────────────────────────
  weighted_sets as (
    select
      l.recorded_at,
      l.weight_lbs,
      max(l.weight_lbs) over (
        partition by l.user_id, l.exercise_key
        -- recorded_at is identical for every set within one workout (see the
        -- rest-between-sets comment above), so set_position breaks ties
        -- deterministically within a workout; l.id is a final tiebreak.
        order by l.recorded_at, l.set_position, l.id
        rows between unbounded preceding and 1 preceding
      ) as prior_max
    from public.lift_set_logs l
    where l.weight_lbs is not null
  ),
  pr_events as (
    select recorded_at
    from weighted_sets
    where prior_max is not null and weight_lbs > prior_max
  ),
  prs_cur as (select count(*)::bigint as n from pr_events, bounds b where recorded_at >= b.cur_start and recorded_at < b.cur_end),
  prs_prior as (select count(*)::bigint as n from pr_events, bounds b where recorded_at >= b.prior_start and recorded_at < b.cur_start)

  select jsonb_build_object(
    'clamped_days', (select days from bounds),
    'headline', jsonb_build_object(
      'workouts_total', (select n from workouts_total),
      'prior_workouts_total', (select n from prior_workouts_total),
      'active_loggers', (select n from active_loggers),
      'prior_active_loggers', (select n from prior_active_loggers),
      'workouts_per_active_user_week', (
        select round(
          (select n from workouts_total)::numeric
            / nullif((select n from active_loggers), 0)
            / nullif((select days from bounds), 0) * 7.0,
          2
        )
      ),
      'prior_workouts_per_active_user_week', (
        select round(
          (select n from prior_workouts_total)::numeric
            / nullif((select n from prior_active_loggers), 0)
            / nullif((select days from bounds), 0) * 7.0,
          2
        )
      ),
      'median_duration_seconds', (select percentile_cont(0.5) within group (order by secs) from durations),
      'prior_median_duration_seconds', (select percentile_cont(0.5) within group (order by secs) from durations_prior),
      'p90_duration_seconds', (select percentile_cont(0.9) within group (order by secs) from durations),
      'median_sets_per_workout', (select percentile_cont(0.5) within group (order by n) from sets_per_workout),
      'p90_sets_per_workout', (select percentile_cont(0.9) within group (order by n) from sets_per_workout),
      'median_exercises_per_workout', (select percentile_cont(0.5) within group (order by exercise_count) from cw_cur),
      'median_rest_seconds', (select percentile_cont(0.5) within group (order by secs) from rest_seconds),
      'total_sets_logged', (select n from total_sets),
      'prior_total_sets_logged', (select n from total_sets_prior),
      'total_volume_lbs', (select lbs from volume),
      'prior_total_volume_lbs', (select lbs from volume_prior),
      'live_active_sessions', (select n from live_sessions)
    ),
    'daily_volume_series', (select series from daily_series_json),
    'workouts_per_user_distribution', (select buckets from distribution_json),
    'sourcing_mix', (select mix from sourcing_json),
    'scheduled', jsonb_build_object(
      'created', (select total from scheduled_agg),
      'completed', (select completed from scheduled_agg),
      'completion_pct', (
        select round(
          100.0 * completed / nullif(total - cancelled, 0), 1
        ) from scheduled_agg
      )
    ),
    'streaks', jsonb_build_object(
      'streak_eligible_users', (select eligible_users from streak_summary),
      'users_with_active_streak', (select active_streak_users from streak_summary),
      'active_streak_share_pct', (
        select round(100.0 * active_streak_users / nullif(eligible_users, 0), 1)
        from streak_summary
      ),
      'longest_streak_days_max', (select longest_streak_days_max from streak_summary),
      'current_streak_distribution', (select buckets from streak_distribution_json),
      'freezes_earned_in_window', (select earned_in_window from freeze_agg),
      'freezes_consumed_in_window', (select consumed_in_window from freeze_agg),
      'freeze_balance_outstanding', (select n from freeze_balance),
      'rest_days_logged_in_window', (select n from rest_days_actual)
    ),
    'cardio', jsonb_build_object(
      'sessions_total', (select sessions_total from cardio_agg),
      'prior_sessions_total', (select n from cardio_prior),
      'gps_sessions', (select gps_sessions from cardio_agg),
      'quicklog_sessions', (select quicklog_sessions from cardio_agg),
      'total_distance_mi', (select total_distance_mi from cardio_agg),
      'total_duration_min', (select total_duration_min from cardio_agg)
    ),
    'tracking', jsonb_build_object(
      'body_weight_users', (select bw_users from tracking_agg),
      'body_weight_adoption_pct', (select round(100.0 * bw_users / nullif((select n from active_loggers), 0), 1) from tracking_agg),
      'waist_users', (select waist_users from tracking_agg),
      'waist_adoption_pct', (select round(100.0 * waist_users / nullif((select n from active_loggers), 0), 1) from tracking_agg),
      'checkin_users', (select checkin_users from tracking_agg),
      'checkin_adoption_pct', (select round(100.0 * checkin_users / nullif((select n from active_loggers), 0), 1) from tracking_agg),
      'retention_trackers_pct', (
        select round(100.0 * tracker_retained_n / nullif(tracker_cohort_n, 0), 1) from retention_correlation
      ),
      'retention_non_trackers_pct', (
        select round(100.0 * non_tracker_retained_n / nullif(non_tracker_cohort_n, 0), 1) from retention_correlation
      )
    ),
    'catalogue', jsonb_build_object(
      'top_exercises', (select list from top_exercises_json),
      'unmatched_queries_seen_in_window', (select queries_seen from unmatched_agg),
      'top_unmatched', (select list from top_unmatched_json),
      'new_exercise_suggestions', (select n from suggestions_cur)
    ),
    'prs', jsonb_build_object(
      'prs_in_window', (select n from prs_cur),
      'prior_prs_in_window', (select n from prs_prior)
    )
  );
$$;

-- from 219_board_monetization.sql
create or replace function public.board_monetization_metrics(p_days int default 30)
returns table (
  days                              int,

  -- Coaching marketplace GMV / take (coaching_transactions; gross_cents /
  -- refunded_cents / platform_fee_cents / net_cents are all integer cents,
  -- see sql/048_coaching_transactions.sql).
  coaching_gmv_cents                bigint,
  coaching_refunded_cents           bigint,
  coaching_platform_fee_cents       bigint,
  coaching_net_payout_cents         bigint,
  coaching_txn_count                bigint,
  prior_coaching_gmv_cents          bigint,
  prior_coaching_txn_count          bigint,
  coaching_gmv_by_provider          jsonb,

  -- Daily/weekly gross revenue series (bucket_days: 1 up to a 120-day
  -- window, 7 beyond that so a 365-day window still returns <= ~53 points).
  revenue_series                    jsonb,

  -- Coaching MRR level + window movement, from coaching_entitlements
  -- (access_active / granted_at / revoked_at) joined to coaching_offers
  -- (amount_cents, billing_interval) for the monthly-normalized price.
  coaching_mrr_cents                numeric,
  coaching_new_mrr_cents            numeric,
  coaching_churned_mrr_cents        numeric,
  coaching_net_new_mrr_cents        numeric,
  coaching_mrr_by_provider          jsonb,

  -- Trial -> paid funnel, app subscriptions only (subscription_state).
  trials_started                    bigint,
  trials_reached_end                bigint,
  trials_converted                  bigint,
  trials_still_active               bigint,
  trials_expired_no_convert         bigint,
  prior_trials_started              bigint,
  prior_trials_converted            bigint,
  median_days_to_convert            numeric,

  -- Plan / price-point performance: coaching_offers rows + RevenueCat
  -- product rows in one array (see field "source").
  plan_rows                         jsonb,

  -- Distinct paying coaching accounts right now (access_active = true),
  -- for ARPPU alongside RevenueCat's active_subscriptions.
  paying_users_coaching             bigint,

  -- Refunds (coaching_transactions.refunded_cents > 0). Disputes are NOT
  -- tracked in any table in this schema (no coaching_disputes table, and
  -- coaching_stripe_events only logs event ids for webhook idempotency, not
  -- dispute outcomes) — omitted rather than guessed at.
  refund_count                      bigint,
  refund_amount_cents               bigint,
  prior_refund_count                bigint,
  prior_refund_amount_cents         bigint,

  -- Promo / discount / free-grant load.
  discount_redemptions_count        bigint,
  free_grant_redemptions_count      bigint,
  active_discount_codes             bigint,
  manual_free_grants_count          bigint,
  pro_trial_codes_redeemed          bigint,
  pro_pass_codes_redeemed           bigint,

  -- Escrow position (coaching_payment_allocations.amount_cents; see
  -- sql/172_coaching_stripe_connect_payouts.sql).
  escrow_held_cents                 bigint,
  escrow_on_hold_cents              bigint,
  escrow_released_cents             bigint,
  escrow_failed_cents               bigint,
  escrow_released_in_window_cents   bigint
)
language sql
stable
as $$
  with window_days as (
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      days,
      timezone('utc', now()) - make_interval(days => days)       as cur_start,
      timezone('utc', now())                                     as cur_end,
      timezone('utc', now()) - make_interval(days => days * 2)   as prior_start
    from window_days
  ),

  -- ---------------------------------------------------------------------
  -- Coaching GMV / refunds / take
  -- ---------------------------------------------------------------------
  txn_cur as (
    select t.*
    from public.coaching_transactions t, bounds b
    where t.created_at >= b.cur_start and t.created_at < b.cur_end
      and lower(t.currency) = 'usd'
  ),
  txn_prior as (
    select t.*
    from public.coaching_transactions t, bounds b
    where t.created_at >= b.prior_start and t.created_at < b.cur_start
      and lower(t.currency) = 'usd'
  ),
  gmv_cur as (
    select
      coalesce(sum(greatest(gross_cents - refunded_cents, 0))
        filter (where status in ('paid', 'partially_refunded')), 0) as gmv_cents,
      coalesce(sum(platform_fee_cents)
        filter (where status in ('paid', 'partially_refunded')), 0) as platform_fee_cents,
      coalesce(sum(net_cents)
        filter (where status in ('paid', 'partially_refunded')), 0) as net_payout_cents,
      count(*) filter (where status in ('paid', 'partially_refunded')) as txn_count,
      coalesce(sum(refunded_cents) filter (where refunded_cents > 0), 0) as refund_amount_cents,
      count(*) filter (where refunded_cents > 0) as refund_count
    from txn_cur
  ),
  gmv_prior as (
    select
      coalesce(sum(greatest(gross_cents - refunded_cents, 0))
        filter (where status in ('paid', 'partially_refunded')), 0) as gmv_cents,
      count(*) filter (where status in ('paid', 'partially_refunded')) as txn_count,
      coalesce(sum(refunded_cents) filter (where refunded_cents > 0), 0) as refund_amount_cents,
      count(*) filter (where refunded_cents > 0) as refund_count
    from txn_prior
  ),
  gmv_by_provider_agg as (
    select jsonb_agg(row order by gmv_cents desc) as arr
    from (
      select jsonb_build_object(
        'provider', coalesce(payment_provider, 'stripe'),
        'gmv_cents', coalesce(sum(greatest(gross_cents - refunded_cents, 0))
          filter (where status in ('paid', 'partially_refunded')), 0),
        'txn_count', count(*) filter (where status in ('paid', 'partially_refunded'))
      ) as row,
      coalesce(sum(greatest(gross_cents - refunded_cents, 0))
        filter (where status in ('paid', 'partially_refunded')), 0) as gmv_cents
      from txn_cur
      group by coalesce(payment_provider, 'stripe')
      limit 10
    ) s
  ),

  -- ---------------------------------------------------------------------
  -- Revenue time series (bucketed, capped)
  -- ---------------------------------------------------------------------
  bucket_cfg as (
    select case when days <= 120 then 1 else 7 end as bucket_days
    from window_days
  ),
  buckets as (
    select gs::date as bucket_start
    from bucket_cfg c, bounds b,
      lateral generate_series(
        date_trunc('day', b.cur_start),
        date_trunc('day', b.cur_end),
        (c.bucket_days || ' days')::interval
      ) as gs
    limit 400
  ),
  bucketed_txn as (
    select
      buckets.bucket_start,
      coalesce(sum(greatest(t.gross_cents - t.refunded_cents, 0)), 0) as gross_cents
    from buckets
    cross join bucket_cfg c
    left join public.coaching_transactions t
      on lower(t.currency) = 'usd'
      and t.status in ('paid', 'partially_refunded')
      and t.created_at >= buckets.bucket_start
      and t.created_at < buckets.bucket_start + (c.bucket_days || ' days')::interval
    group by buckets.bucket_start
  ),
  revenue_series_agg as (
    select jsonb_agg(
      jsonb_build_object(
        'bucket_start', bucket_start,
        'label', to_char(bucket_start, 'Mon DD'),
        'gross_cents', gross_cents
      ) order by bucket_start
    ) as arr
    from bucketed_txn
  ),

  -- ---------------------------------------------------------------------
  -- Coaching MRR level + movement (entitlements x offers)
  -- ---------------------------------------------------------------------
  ent_all as (
    select
      e.id, e.access_active, e.payment_provider, e.granted_at, e.revoked_at, e.email,
      o.amount_cents, o.billing_interval, o.offer_type
    from public.coaching_entitlements e
    left join public.coaching_offers o on o.id = e.offer_id
  ),
  ent_monthly as (
    select
      *,
      case
        when offer_type = 'subscription' and billing_interval = 'month' then amount_cents::numeric
        when offer_type = 'subscription' and billing_interval = 'year' then amount_cents::numeric / 12.0
        else null
      end as monthly_cents
    from ent_all
  ),
  mrr_now as (
    select coalesce(sum(monthly_cents), 0) as v
    from ent_monthly
    where access_active = true
  ),
  mrr_by_provider_agg as (
    select jsonb_agg(row order by mrr_cents desc) as arr
    from (
      select jsonb_build_object(
          'provider', coalesce(payment_provider, 'stripe'),
          'mrr_cents', coalesce(sum(monthly_cents), 0)
        ) as row,
        coalesce(sum(monthly_cents), 0) as mrr_cents
      from ent_monthly
      where access_active = true
      group by coalesce(payment_provider, 'stripe')
      limit 10
    ) s
  ),
  new_mrr as (
    select coalesce(sum(monthly_cents), 0) as v
    from ent_monthly, bounds b
    where granted_at >= b.cur_start and granted_at < b.cur_end
  ),
  churned_mrr as (
    select coalesce(sum(monthly_cents), 0) as v
    from ent_monthly, bounds b
    where revoked_at >= b.cur_start and revoked_at < b.cur_end
  ),
  paying_users as (
    select count(distinct lower(email)) as v
    from public.coaching_entitlements
    where access_active = true
  ),

  -- ---------------------------------------------------------------------
  -- Trial -> paid funnel (subscription_state: RevenueCat mirror carrying
  -- the actual trial lifecycle timestamps).
  -- ---------------------------------------------------------------------
  trial_cur as (
    select s.*
    from public.subscription_state s, bounds b
    where s.trial_start_at is not null
      and s.trial_start_at >= b.cur_start and s.trial_start_at < b.cur_end
  ),
  trial_prior as (
    select s.*
    from public.subscription_state s, bounds b
    where s.trial_start_at is not null
      and s.trial_start_at >= b.prior_start and s.trial_start_at < b.cur_start
  ),
  trial_cur_stats as (
    select
      count(*) as started,
      count(*) filter (where trial_end_at is not null and trial_end_at <= timezone('utc', now())) as reached_end,
      count(*) filter (
        where current_period_start_at is not null
          and trial_end_at is not null
          and current_period_start_at >= trial_end_at
      ) as converted,
      count(*) filter (where status = 'trialing') as still_active,
      count(*) filter (
        where status = 'expired'
          and (current_period_start_at is null or trial_end_at is null or current_period_start_at < trial_end_at)
      ) as expired_no_convert
    from trial_cur
  ),
  trial_prior_stats as (
    select
      count(*) as started,
      count(*) filter (
        where current_period_start_at is not null
          and trial_end_at is not null
          and current_period_start_at >= trial_end_at
      ) as converted
    from trial_prior
  ),
  median_convert as (
    select percentile_cont(0.5) within group (
      order by extract(epoch from (current_period_start_at - trial_start_at)) / 86400.0
    ) as v
    from trial_cur
    where current_period_start_at is not null
      and trial_end_at is not null
      and current_period_start_at >= trial_end_at
  ),

  -- ---------------------------------------------------------------------
  -- Plan / price-point performance: coaching_offers + RevenueCat products.
  -- ---------------------------------------------------------------------
  offer_rows as (
    select
      o.id,
      o.name,
      o.offer_type,
      o.billing_interval,
      o.amount_cents,
      o.tier,
      (
        select count(*) from public.coaching_entitlements e
        where e.offer_id = o.id and e.access_active = true
      ) as subscribers,
      (
        select coalesce(sum(greatest(t.gross_cents - t.refunded_cents, 0)), 0)
        from public.coaching_transactions t, bounds b
        where t.offer_id = o.id
          and t.created_at >= b.cur_start and t.created_at < b.cur_end
          and t.status in ('paid', 'partially_refunded')
          and lower(t.currency) = 'usd'
      ) as revenue_window_cents,
      (
        select count(*) from public.coaching_entitlements e, bounds b
        where e.offer_id = o.id
          and e.revoked_at >= b.cur_start and e.revoked_at < b.cur_end
      ) as churned_window
    from public.coaching_offers o
    where o.active = true
  ),
  offer_rows_json as (
    select jsonb_agg(
      jsonb_build_object(
        'source', 'coaching',
        'id', id,
        'name', name,
        'offer_type', offer_type,
        'billing_interval', billing_interval,
        'tier', tier,
        'price_cents', amount_cents,
        'subscribers', subscribers,
        'revenue_window_cents', revenue_window_cents,
        'mrr_contribution_cents',
          case
            when offer_type = 'subscription' and billing_interval = 'month' then subscribers * amount_cents
            when offer_type = 'subscription' and billing_interval = 'year' then round(subscribers * amount_cents / 12.0)
            else null
          end,
        'churn_rate_pct',
          round(100.0 * churned_window / nullif(subscribers + churned_window, 0), 1)
      ) order by revenue_window_cents desc
    ) as arr
    from (select * from offer_rows order by revenue_window_cents desc limit 60) s
  ),
  -- RevenueCat product rows. List prices are duplicated from
  -- admin_revenuecat_metrics.py's _PRODUCT_MRR_CENTS / _DEFAULT_MONTHLY_MRR_CENTS
  -- (FitFo does not have a per-product price table in this DB); keep both in
  -- sync if pricing changes. "subscribers" = currently paying (active, or
  -- cancelled-but-not-yet-expired); trialing users are NOT paying and are
  -- excluded here (they show up in the trial funnel instead). Churn uses
  -- last_event_at as a proxy for the cancellation/expiry timestamp — there is
  -- no dedicated cancelled_at column on revenuecat_users.
  rc_base as (
    select
      coalesce(nullif(trim(product_id), ''), 'unknown') as product_id,
      case
        when product_id ilike '%annual%' or product_id ilike '%year%' then 417
        else 999
      end as price_cents,
      case
        when product_id ilike '%annual%' or product_id ilike '%year%' then 'year'
        else 'month'
      end as billing_interval,
      subscription_status,
      expires_at,
      last_event_at
    from public.revenuecat_users
  ),
  rc_rows as (
    select
      product_id,
      max(price_cents) as price_cents,
      max(billing_interval) as billing_interval,
      count(*) filter (
        where subscription_status = 'active'
           or (subscription_status = 'cancelled' and expires_at is not null and expires_at > timezone('utc', now()))
      ) as subscribers,
      count(*) filter (
        where subscription_status in ('cancelled', 'expired')
        and last_event_at is not null and last_event_at >= (select cur_start from bounds)
        and last_event_at < (select cur_end from bounds)
      ) as churned_window
    from rc_base
    group by product_id
  ),
  rc_rows_json as (
    select jsonb_agg(
      jsonb_build_object(
        'source', 'app',
        'id', product_id,
        'name', product_id,
        'offer_type', 'subscription',
        'billing_interval', billing_interval,
        'tier', null,
        'price_cents', price_cents,
        'subscribers', subscribers,
        'revenue_window_cents', null,
        'mrr_contribution_cents', subscribers * price_cents,
        'churn_rate_pct', round(100.0 * churned_window / nullif(subscribers + churned_window, 0), 1)
      ) order by subscribers * price_cents desc
    ) as arr
    from (select * from rc_rows order by subscribers * price_cents desc limit 40) s
  ),
  plan_rows_agg as (
    select
      coalesce((select arr from offer_rows_json), '[]'::jsonb)
      || coalesce((select arr from rc_rows_json), '[]'::jsonb) as arr
  ),

  -- ---------------------------------------------------------------------
  -- Promo / discount / free-grant load.
  -- ---------------------------------------------------------------------
  promo_redemptions_cur as (
    select r.*, pc.kind
    from public.coaching_promo_redemptions r
    join public.coaching_promo_codes pc on pc.id = r.promo_code_id, bounds b
    where r.redeemed_at >= b.cur_start and r.redeemed_at < b.cur_end
  ),
  promo_stats as (
    select
      count(*) filter (where kind = 'discount') as discount_redemptions,
      count(*) filter (where kind = 'free_grant') as free_grant_redemptions
    from promo_redemptions_cur
  ),
  active_discount_codes_agg as (
    select count(*) as v
    from public.coaching_promo_codes
    where kind = 'discount' and active = true
  ),
  manual_grants_agg as (
    select count(*) as v
    from public.coaching_manual_tier_grants g, bounds b
    where g.granted_at >= b.cur_start and g.granted_at < b.cur_end
  ),
  -- admin_managed_codes.redemption_count is a running total with no
  -- per-redemption timestamp log, so this is all-time, not window-scoped —
  -- surfaced as such in the Python payload's definition text.
  managed_codes_agg as (
    select
      coalesce(sum(redemption_count) filter (where code_type = 'pro_trial'), 0) as pro_trial_redeemed,
      coalesce(sum(redemption_count) filter (where code_type = 'pro_pass'), 0) as pro_pass_redeemed
    from public.admin_managed_codes
  ),

  -- ---------------------------------------------------------------------
  -- Escrow position.
  -- ---------------------------------------------------------------------
  escrow_totals as (
    select
      coalesce(sum(amount_cents) filter (where escrow_status = 'held'), 0) as held_cents,
      coalesce(sum(amount_cents) filter (where escrow_status = 'on_hold'), 0) as on_hold_cents,
      coalesce(sum(amount_cents) filter (where escrow_status = 'released'), 0) as released_cents,
      coalesce(sum(amount_cents) filter (where escrow_status = 'failed'), 0) as failed_cents
    from public.coaching_payment_allocations
    where lower(currency) = 'usd'
  ),
  escrow_released_window as (
    select coalesce(sum(amount_cents), 0) as v
    from public.coaching_payment_allocations a, bounds b
    where a.escrow_status = 'released'
      and a.released_at >= b.cur_start and a.released_at < b.cur_end
      and lower(a.currency) = 'usd'
  )

  select
    (select days from window_days),

    (select gmv_cents from gmv_cur)::bigint,
    (select refund_amount_cents from gmv_cur)::bigint,
    (select platform_fee_cents from gmv_cur)::bigint,
    (select net_payout_cents from gmv_cur)::bigint,
    (select txn_count from gmv_cur)::bigint,
    (select gmv_cents from gmv_prior)::bigint,
    (select txn_count from gmv_prior)::bigint,
    coalesce((select arr from gmv_by_provider_agg), '[]'::jsonb),

    coalesce((select arr from revenue_series_agg), '[]'::jsonb),

    (select v from mrr_now),
    (select v from new_mrr),
    (select v from churned_mrr),
    (select v from new_mrr) - (select v from churned_mrr),
    coalesce((select arr from mrr_by_provider_agg), '[]'::jsonb),

    (select started from trial_cur_stats)::bigint,
    (select reached_end from trial_cur_stats)::bigint,
    (select converted from trial_cur_stats)::bigint,
    (select still_active from trial_cur_stats)::bigint,
    (select expired_no_convert from trial_cur_stats)::bigint,
    (select started from trial_prior_stats)::bigint,
    (select converted from trial_prior_stats)::bigint,
    (select v from median_convert),

    coalesce((select arr from plan_rows_agg), '[]'::jsonb),

    (select v from paying_users)::bigint,

    (select refund_count from gmv_cur)::bigint,
    (select refund_amount_cents from gmv_cur)::bigint,
    (select refund_count from gmv_prior)::bigint,
    (select refund_amount_cents from gmv_prior)::bigint,

    (select discount_redemptions from promo_stats)::bigint,
    (select free_grant_redemptions from promo_stats)::bigint,
    (select v from active_discount_codes_agg)::bigint,
    (select v from manual_grants_agg)::bigint,
    (select pro_trial_redeemed from managed_codes_agg)::bigint,
    (select pro_pass_redeemed from managed_codes_agg)::bigint,

    (select held_cents from escrow_totals)::bigint,
    (select on_hold_cents from escrow_totals)::bigint,
    (select released_cents from escrow_totals)::bigint,
    (select failed_cents from escrow_totals)::bigint,
    (select v from escrow_released_window)::bigint;
$$;

-- from 220_board_coaching.sql
create or replace function public.board_coaching_metrics(p_days int default 30)
returns table (
  window_days                       int,
  total_coaches                     bigint,
  active_coaches                    bigint,
  coaches_zero_clients              bigint,
  prior_coaches_zero_clients        bigint,
  active_coaching_clients           bigint,
  prior_active_coaching_clients     bigint,
  new_clients_total                 bigint,
  prior_new_clients_total           bigint,
  churned_clients_total             bigint,
  prior_churned_clients_total       bigint,
  coaching_mrr_cents                bigint,
  prior_coaching_mrr_cents          bigint,
  client_churn_rate_pct             numeric,
  prior_client_churn_rate_pct       numeric,
  median_clients_per_coach          numeric,
  prior_median_clients_per_coach    numeric,
  median_response_seconds           numeric,
  prior_median_response_seconds     numeric,
  funnel_applications_total         bigint,
  funnel_approved_total             bigint,
  funnel_onboarded_total            bigint,
  funnel_first_client_total         bigint,
  funnel_first_payout_total         bigint,
  clients_no_intake                 bigint,
  clients_no_program                bigint,
  clients_at_risk_total             bigint,
  legacy_program_generations_window bigint,
  v2_runs_window                    bigint,
  v2_runs_completed_window          bigint,
  v2_runs_failed_window             bigint,
  v2_failure_rate_pct               numeric,
  automation_runs_window            bigint,
  automation_runs_failed_window     bigint,
  automation_failure_rate_pct       numeric,
  ai_coach_sessions_window          bigint,
  ai_coach_messages_window          bigint,
  tool_usage_json                   jsonb,
  leaderboard_revenue_json          jsonb,
  leaderboard_quality_json          jsonb,
  coach_table_json                  jsonb,
  coach_table_total                 bigint,
  at_risk_json                      jsonb
)
language plpgsql
stable
as $$
declare
  -- Clamp like every other board RPC: 1-365 days, default 30.
  v_days int := greatest(1, least(coalesce(p_days, 30), 9999));

  -- See the PARKED-schema guard header comment above.
  v_has_tier_configs    boolean := to_regclass('public.coaching_tier_configs') is not null;
  v_has_tier_changed_at boolean := false;

  -- Populated up front from the two guarded probes below, then read by the
  -- CTE chain via jsonb_array_elements — the chain itself never names
  -- coaching_tier_configs or coaching_clients.tier_changed_at. Both default
  -- to an empty array, i.e. "no data", which is exactly what makes the
  -- downstream computations degrade to their documented fallbacks.
  v_tier_prices      jsonb := '[]'::jsonb;  -- [{coach_id, tier_slug, price_monthly_cents}, ...]
  v_client_cancel_at jsonb := '[]'::jsonb;  -- [{client_id, cancel_at}, ...]
begin
  -- coaching_clients.tier_changed_at: to_regclass can't see column-level
  -- differences (the table itself always exists), so probe it directly.
  begin
    perform tier_changed_at from public.coaching_clients limit 0;
    v_has_tier_changed_at := true;
  exception when undefined_column then
    v_has_tier_changed_at := false;
  end;

  if v_has_tier_configs then
    execute $q$
      select coalesce(
        jsonb_agg(jsonb_build_object(
          'coach_id', coach_id,
          'tier_slug', tier_slug,
          'price_monthly_cents', price_monthly_cents
        )),
        '[]'::jsonb
      )
      from public.coaching_tier_configs
    $q$
    into v_tier_prices;
  end if;

  if v_has_tier_changed_at then
    execute $q$
      select coalesce(
        jsonb_agg(jsonb_build_object('client_id', id, 'cancel_at', tier_changed_at)),
        '[]'::jsonb
      )
      from public.coaching_clients
      where tier_changed_at is not null
    $q$
    into v_client_cancel_at;
  end if;

  return query
  with window_days as (
    select v_days as days
  ),
  tier_prices as (
    select
      (r ->> 'coach_id')::uuid as coach_id,
      r ->> 'tier_slug' as tier_slug,
      (r ->> 'price_monthly_cents')::int as price_monthly_cents
    from jsonb_array_elements(v_tier_prices) as r
  ),
  client_cancel_at as (
    select
      (r ->> 'client_id')::uuid as client_id,
      (r ->> 'cancel_at')::timestamptz as cancel_at
    from jsonb_array_elements(v_client_cancel_at) as r
  ),
  b as (
    select
      timezone('utc', now()) as now_ts,
      timezone('utc', now()) - make_interval(days => w.days) as win_start,
      timezone('utc', now()) - make_interval(days => 2 * w.days) as prior_start
    from window_days w
  ),

  -- ---------------------------------------------------------------------
  -- Coaches + legacy-tier-slug mapping (mirrors coaching_analytics.py's
  -- _TIER_SLUG, so MRR here matches the existing coach dashboard's math).
  -- ---------------------------------------------------------------------
  coaches as (
    select
      c.id as coach_id,
      coalesce(c.brand_name, c.name, c.handle, 'Unknown') as coach_name,
      c.handle,
      c.active,
      c.created_at,
      c.steady_price_cents,
      c.founder_price_cents
    from public.coaching_coaches c
    where c.id <> 'a1000000-0000-4000-8000-0000000000f1'::uuid
      and lower(coalesce(c.handle, '')) <> 'fitfo-pro'
      and lower(coalesce(c.email, '')) <> 'pro-nutrition@fitfo.app'
  ),
  tier_slug_map (legacy_tier, tier_slug) as (
    values
      ('free', 'free'), ('group', 'group'), ('one_on_one', 'solo'),
      ('app', 'app'), ('app_calls', 'app_calls'),
      ('solo', 'solo'), ('solo_calls', 'solo_calls')
  ),
  clients_priced as (
    select
      cl.id as client_id,
      cl.coach_id,
      cl.status,
      cl.tier,
      -- See the PARKED-schema guard header comment: sourced from the
      -- pre-loaded client_cancel_at CTE, not cl.tier_changed_at directly, so
      -- this CTE (and everything downstream that reads cp.tier_changed_at)
      -- never breaks CREATE FUNCTION when that column is absent — it's just
      -- null for every client, which reads as "cancellation timing unknown."
      cca.cancel_at as tier_changed_at,
      cl.stripe_subscription_id,
      cl.created_at,
      cl.profile_id,
      (
        (cl.tier is not null and cl.tier <> 'free')
        or cl.stripe_subscription_id is not null
      ) as is_paying,
      coalesce(
        (
          -- See the PARKED-schema guard header comment: sourced from the
          -- pre-loaded tier_prices CTE, not public.coaching_tier_configs
          -- directly. Empty (guard false) falls straight through to the
          -- same hardcoded fallback price used whenever a coach simply has
          -- no matching tier_configs row today.
          select tp.price_monthly_cents
          from tier_prices tp
          where tp.coach_id = cl.coach_id
            and tp.tier_slug = coalesce(
              (select m.tier_slug from tier_slug_map m where m.legacy_tier = cl.tier),
              cl.tier,
              'free'
            )
          limit 1
        ),
        case
          when cl.tier = 'group' then coalesce(co.steady_price_cents, co.founder_price_cents, 9700)
          when cl.tier = 'one_on_one' then 50000
          else 0
        end
      ) as monthly_price_cents
    from public.coaching_clients cl
    join public.coaching_coaches co on co.id = cl.coach_id
    left join client_cancel_at cca on cca.client_id = cl.id
  ),

  -- ---------------------------------------------------------------------
  -- Per-coach client rollup: active/new/churned counts, MRR, retention, and
  -- an "as-of window start" reconstruction (created_at < win_start, and
  -- still counted active unless it cancelled before win_start per
  -- tier_changed_at) purely so the company headline KPIs can carry a
  -- prior-period delta. This is an approximation: a client's cancellation
  -- moment is only known via tier_changed_at, and monthly_price_cents uses
  -- TODAY's tier pricing even for the "as of window start" reconstruction
  -- (tier_configs carries no price history) — documented, not silently
  -- assumed.
  -- ---------------------------------------------------------------------
  client_rollup as (
    select
      cp.coach_id,
      count(*) filter (where cp.status = 'active') as active_clients,
      count(*) filter (where cp.status = 'active' and cp.is_paying) as active_paying_clients,
      sum(cp.monthly_price_cents) filter (where cp.status = 'active' and cp.is_paying) as mrr_cents,
      count(*) filter (where cp.created_at >= b.win_start) as new_clients_window,
      count(*) filter (
        where cp.status = 'cancelled' and cp.tier_changed_at is not null
          and cp.tier_changed_at >= b.win_start
      ) as churned_clients_window,
      count(*) filter (
        where cp.status = 'cancelled' and cp.tier_changed_at is not null
          and cp.tier_changed_at >= b.prior_start and cp.tier_changed_at < b.win_start
      ) as prior_churned_clients_window,
      count(*) filter (
        where cp.created_at >= b.prior_start and cp.created_at < b.win_start
      ) as prior_new_clients_window,
      count(*) filter (
        where cp.created_at < b.win_start
          and (
            cp.status = 'active'
            or (cp.status = 'cancelled' and cp.tier_changed_at is not null and cp.tier_changed_at >= b.win_start)
          )
      ) as asof_active_clients,
      sum(cp.monthly_price_cents) filter (
        where cp.created_at < b.win_start
          and cp.is_paying
          and (
            cp.status = 'active'
            or (cp.status = 'cancelled' and cp.tier_changed_at is not null and cp.tier_changed_at >= b.win_start)
          )
      ) as asof_mrr_cents
    from clients_priced cp
    cross join b
    group by cp.coach_id
  ),

  -- ---------------------------------------------------------------------
  -- Payouts (mirrors app/routers/coaching_admin.py::list_payouts exactly:
  -- owed = net_cents - refunded_cents where status <> 'refunded' and
  -- paid_out_at is null; NOT windowed, since "what we owe right now" is a
  -- live balance, not a trailing-period figure). GMV and "paid this window"
  -- are windowed by created_at / paid_out_at respectively.
  -- ---------------------------------------------------------------------
  txn_agg as (
    select
      t.coach_id,
      sum(t.gross_cents) filter (where t.created_at >= b.win_start) as gmv_cents,
      sum(t.net_cents - t.refunded_cents) filter (
        where t.status <> 'refunded' and t.paid_out_at is null
      ) as payout_owed_cents,
      sum(t.net_cents) filter (
        where t.paid_out_at is not null and t.paid_out_at >= b.win_start
      ) as payout_paid_cents_window
    from public.coaching_transactions t
    cross join b
    group by t.coach_id
  ),

  -- ---------------------------------------------------------------------
  -- Chat response latency. See the header comment for the precise
  -- definition. chat_directed is intentionally NOT window-filtered so the
  -- lag/lead window functions never mistake a mid-conversation message for
  -- a thread boundary just because it sits near p_days.
  -- ---------------------------------------------------------------------
  chat_directed as (
    select
      m.coach_id,
      m.client_id,
      m.created_at,
      m.sender_is_coach,
      lag(m.sender_is_coach) over (
        partition by m.coach_id, m.client_id order by m.created_at, m.id
      ) as prev_is_coach,
      min(case when m.sender_is_coach then m.created_at end) over (
        partition by m.coach_id, m.client_id order by m.created_at, m.id
        rows between 1 following and unbounded following
      ) as next_coach_reply_at
    from public.coaching_chat_messages m
    where m.chat_kind = 'direct' and m.client_id is not null
  ),
  chat_streaks as (
    -- One row per "unanswered run" opener: a client message whose previous
    -- message (if any) was from the coach. next_coach_reply_at is null when
    -- the run is still open (no coach reply yet).
    select coach_id, client_id, created_at as opened_at, next_coach_reply_at,
      extract(epoch from (next_coach_reply_at - created_at))::numeric as latency_seconds
    from chat_directed
    where sender_is_coach = false and (prev_is_coach is null or prev_is_coach = true)
  ),
  chat_agg as (
    select
      cs.coach_id,
      percentile_cont(0.5) within group (order by cs.latency_seconds) as median_response_seconds,
      count(*) as answered_streaks_window,
      count(*) filter (where cs.latency_seconds <= 86400) as answered_within_24h_window
    from chat_streaks cs
    cross join b
    where cs.next_coach_reply_at is not null and cs.opened_at >= b.win_start
    group by cs.coach_id
  ),
  company_chat as (
    select
      -- ::numeric: percentile_cont() always returns double precision; both
      -- columns here are declared numeric in RETURNS TABLE. See the
      -- comment on median_clients_per_coach above for why this cast wasn't
      -- needed before this function was `language sql`.
      (
        select percentile_cont(0.5) within group (order by cs.latency_seconds)
        from chat_streaks cs cross join b
        where cs.next_coach_reply_at is not null and cs.opened_at >= b.win_start
      )::numeric as median_response_seconds,
      (
        select percentile_cont(0.5) within group (order by cs.latency_seconds)
        from chat_streaks cs cross join b
        where cs.next_coach_reply_at is not null
          and cs.opened_at >= b.prior_start and cs.opened_at < b.win_start
      )::numeric as prior_median_response_seconds
  ),
  last_contact as (
    -- Most recent COACH-authored message per (coach, client) direct thread —
    -- the anchor for "no coach contact in N days".
    select coach_id, client_id, max(created_at) as last_coach_message_at
    from public.coaching_chat_messages
    where chat_kind = 'direct' and sender_is_coach = true and client_id is not null
    group by coach_id, client_id
  ),

  -- ---------------------------------------------------------------------
  -- Weekly hub check-ins (coaching_checkins carries its own coach_id — no
  -- join needed) and the light daily log (coaching_daily_checkins, joined
  -- via client_id, a distinct signal: "workout completion rate").
  -- ---------------------------------------------------------------------
  checkins_agg as (
    select
      ch.coach_id,
      count(*) filter (where ch.submitted_at >= b.win_start) as checkins_submitted_window,
      count(*) filter (where ch.submitted_at >= b.win_start and ch.reviewed_at is not null) as checkins_reviewed_window
    from public.coaching_checkins ch
    cross join b
    group by ch.coach_id
  ),
  daily_checkin_agg as (
    select
      cl.coach_id,
      count(*) filter (where dc.date >= b.win_start::date) as daily_checkins_window,
      count(*) filter (
        where dc.date >= b.win_start::date and dc.workout_completed in ('yes', 'modified')
      ) as daily_completed_window
    from public.coaching_daily_checkins dc
    join public.coaching_clients cl on cl.id = dc.client_id
    cross join b
    group by cl.coach_id
  ),

  -- ---------------------------------------------------------------------
  -- Programs: "delivered on time" = assigned to the client on or before the
  -- program's own start_date (the only date pair coaching_programs has —
  -- there is no separate "due date").
  -- ---------------------------------------------------------------------
  programs_agg as (
    select
      p.coach_id,
      count(*) filter (where p.assigned_at >= b.win_start) as programs_assigned_window,
      count(*) filter (
        where p.assigned_at >= b.win_start
          and p.assigned_at is not null and p.start_date is not null
          and p.assigned_at::date <= p.start_date
      ) as programs_on_time_window
    from public.coaching_programs p
    cross join b
    where p.is_template = false and p.client_id is not null
    group by p.coach_id
  ),

  -- ---------------------------------------------------------------------
  -- Adherence: coaching_adherence_evaluations has no direct coach_id — it
  -- reaches one via cycle_id -> coaching_client_cycles -> coaching_clients.
  -- ---------------------------------------------------------------------
  adherence_agg as (
    select
      cl.coach_id,
      avg(ae.workout_adherence_pct) as adherence_avg_pct
    from public.coaching_adherence_evaluations ae
    join public.coaching_client_cycles cc on cc.id = ae.cycle_id
    join public.coaching_clients cl on cl.id = cc.client_id
    cross join b
    where ae.evaluated_at >= b.win_start
    group by cl.coach_id
  ),
  testimonial_agg as (
    select
      ct.coach_id,
      count(*) filter (where ct.created_at >= b.win_start) as testimonials_submitted_window,
      count(*) filter (where ct.created_at >= b.win_start and ct.status = 'published') as testimonials_published_window
    from public.coaching_client_testimonials ct
    cross join b
    group by ct.coach_id
  ),

  -- ---------------------------------------------------------------------
  -- Per-coach table, stage 1: every named rate/ratio the score formula and
  -- the UI need, computed once so stage 2 (the score) references them by
  -- name instead of re-deriving the same expression twice.
  -- ---------------------------------------------------------------------
  per_coach_raw as (
    select
      c.coach_id,
      c.coach_name,
      c.handle,
      c.active,
      c.created_at,
      coalesce(cr.active_clients, 0) as active_clients,
      coalesce(cr.active_paying_clients, 0) as active_paying_clients,
      coalesce(cr.new_clients_window, 0) as new_clients_window,
      coalesce(cr.churned_clients_window, 0) as churned_clients_window,
      cr.asof_active_clients,
      cr.asof_mrr_cents,
      coalesce(cr.prior_new_clients_window, 0) as prior_new_clients_window,
      coalesce(cr.prior_churned_clients_window, 0) as prior_churned_clients_window,
      round(
        100.0 * coalesce(cr.churned_clients_window, 0)
          / nullif(coalesce(cr.active_clients, 0) + coalesce(cr.churned_clients_window, 0), 0),
        1
      ) as churn_rate_pct,
      round(
        100.0 - (
          100.0 * coalesce(cr.churned_clients_window, 0)
            / nullif(coalesce(cr.active_clients, 0) + coalesce(cr.churned_clients_window, 0), 0)
        ),
        1
      ) as retention_rate_pct,
      coalesce(cr.mrr_cents, 0)::bigint as mrr_cents,
      coalesce(ta.gmv_cents, 0)::bigint as gmv_cents,
      round(coalesce(cr.mrr_cents, 0)::numeric / nullif(coalesce(cr.active_paying_clients, 0), 0), 0) as arpu_cents,
      coalesce(ta.payout_owed_cents, 0)::bigint as payout_owed_cents,
      coalesce(ta.payout_paid_cents_window, 0)::bigint as payout_paid_cents_window,
      ca.median_response_seconds,
      round(
        100.0 * coalesce(ca.answered_within_24h_window, 0) / nullif(ca.answered_streaks_window, 0), 1
      ) as pct_answered_24h,
      coalesce(chk.checkins_submitted_window, 0) as checkins_submitted_window,
      coalesce(chk.checkins_reviewed_window, 0) as checkins_reviewed_window,
      round(
        100.0 * coalesce(chk.checkins_reviewed_window, 0) / nullif(chk.checkins_submitted_window, 0), 1
      ) as checkins_reviewed_rate_pct,
      coalesce(pa.programs_assigned_window, 0) as programs_assigned_window,
      round(
        100.0 * coalesce(pa.programs_on_time_window, 0) / nullif(pa.programs_assigned_window, 0), 1
      ) as programs_on_time_pct,
      round(ada.adherence_avg_pct::numeric, 1) as adherence_avg_pct,
      round(
        100.0 * coalesce(dca.daily_completed_window, 0) / nullif(dca.daily_checkins_window, 0), 1
      ) as workout_completion_rate_pct,
      coalesce(tst.testimonials_submitted_window, 0) as testimonials_submitted_window,
      coalesce(tst.testimonials_published_window, 0) as testimonials_published_window
    from coaches c
    left join client_rollup cr on cr.coach_id = c.coach_id
    left join txn_agg ta on ta.coach_id = c.coach_id
    left join chat_agg ca on ca.coach_id = c.coach_id
    left join checkins_agg chk on chk.coach_id = c.coach_id
    left join programs_agg pa on pa.coach_id = c.coach_id
    left join adherence_agg ada on ada.coach_id = c.coach_id
    left join daily_checkin_agg dca on dca.coach_id = c.coach_id
    left join testimonial_agg tst on tst.coach_id = c.coach_id
  ),
  -- Stage 2: the delivery-health score. Formula (also stated verbatim in the
  -- UI Kpi `definition`):
  --   40% weekly check-ins reviewed (of those submitted this window)
  -- + 30% client messages answered within 24h (of answered runs this window)
  -- + 20% average adherence-evaluation score this window
  -- + 10% (100 - client churn rate this window)
  -- Missing components coalesce to 0 (not a neutral midpoint) — a coach with
  -- no activity in the window scores near zero here, which is the intended
  -- signal ("nothing to evaluate" reads the same as "not delivering"); sort
  -- by active_clients alongside this score to tell the two apart.
  per_coach as (
    select
      pcr.*,
      round(
        0.40 * coalesce(pcr.checkins_reviewed_rate_pct, 0)
        + 0.30 * coalesce(pcr.pct_answered_24h, 0)
        + 0.20 * coalesce(pcr.adherence_avg_pct, 0)
        + 0.10 * greatest(0, 100 - coalesce(pcr.churn_rate_pct, 0)),
        1
      ) as delivery_health_score
    from per_coach_raw pcr
  ),
  per_coach_total as (
    select count(*) as total from per_coach
  ),
  per_coach_capped as (
    select * from per_coach order by active_clients desc nulls last, gmv_cents desc nulls last limit 300
  ),
  per_coach_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'coach_id', coach_id,
          'coach_name', coach_name,
          'handle', handle,
          'active', active,
          'active_clients', active_clients,
          'new_clients_window', new_clients_window,
          'churned_clients_window', churned_clients_window,
          'retention_rate_pct', retention_rate_pct,
          'mrr_cents', mrr_cents,
          'gmv_cents', gmv_cents,
          'arpu_cents', arpu_cents,
          -- Qualified: `median_response_seconds` is also one of this
          -- function's own RETURNS TABLE columns, which (now that this is
          -- plpgsql, not sql) makes it an implicit PL/pgSQL variable too —
          -- an unqualified reference here is ambiguous between that
          -- variable and this per-coach column.
          'median_response_seconds', per_coach_capped.median_response_seconds,
          'pct_answered_24h', pct_answered_24h,
          'checkins_submitted_window', checkins_submitted_window,
          'checkins_reviewed_window', checkins_reviewed_window,
          'checkins_reviewed_rate_pct', checkins_reviewed_rate_pct,
          'programs_assigned_window', programs_assigned_window,
          'programs_on_time_pct', programs_on_time_pct,
          'adherence_avg_pct', adherence_avg_pct,
          'workout_completion_rate_pct', workout_completion_rate_pct,
          'testimonials_submitted_window', testimonials_submitted_window,
          'testimonials_published_window', testimonials_published_window,
          'payout_owed_cents', payout_owed_cents,
          'payout_paid_cents_window', payout_paid_cents_window,
          'delivery_health_score', delivery_health_score,
          -- PARKED-schema availability flags (see header comment). Embedded
          -- here rather than as new top-level output columns to preserve the
          -- existing RETURNS TABLE contract exactly.
          'coaching_tier_pricing_available', v_has_tier_configs,
          'client_churn_timing_available', v_has_tier_changed_at
        )
        order by active_clients desc nulls last, gmv_cents desc nulls last
      ),
      '[]'::jsonb
    ) as rows_json
    from per_coach_capped
  ),
  leaderboard_revenue as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object('label', coach_name, 'value', gmv_cents, 'sub', handle)
        order by gmv_cents desc nulls last
      ),
      '[]'::jsonb
    ) as rows_json
    from (select * from per_coach order by gmv_cents desc nulls last limit 10) top_revenue
  ),
  leaderboard_quality as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object('label', coach_name, 'value', delivery_health_score, 'sub', handle)
        order by delivery_health_score desc nulls last
      ),
      '[]'::jsonb
    ) as rows_json
    -- Restricted to coaches with at least one active client: an idle coach's
    -- score coalesces toward 0 by construction (see the comment above), so
    -- including them here would clutter a "top delivery quality" ranking
    -- with coaches who simply have nothing to deliver yet.
    from (
      select * from per_coach where active_clients > 0
      order by delivery_health_score desc nulls last limit 10
    ) top_quality
  ),

  -- ---------------------------------------------------------------------
  -- Client-side health: at-risk contact list, missing intake, missing
  -- program. Privacy: client rows carry id + username only.
  -- ---------------------------------------------------------------------
  at_risk as (
    select
      cl.id as client_id,
      cl.coach_id,
      coa.coach_name,
      pr.username as client_username,
      lc.last_coach_message_at,
      case
        when lc.last_coach_message_at is null then null
        else floor(extract(epoch from (b.now_ts - lc.last_coach_message_at)) / 86400)::int
      end as days_since_contact
    from public.coaching_clients cl
    join coaches coa on coa.coach_id = cl.coach_id
    left join last_contact lc on lc.coach_id = cl.coach_id and lc.client_id = cl.id
    left join public.profiles pr on pr.id = cl.profile_id
    cross join b
    where cl.status = 'active'
      and (
        lc.last_coach_message_at is null
        or lc.last_coach_message_at < b.now_ts - interval '7 days'
      )
  ),
  at_risk_total as (
    select count(*) as total from at_risk
  ),
  at_risk_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'client_id', client_id,
          'coach_id', coach_id,
          'coach_name', coach_name,
          'client_username', client_username,
          'days_since_contact', days_since_contact
        )
        order by days_since_contact desc nulls first
      ),
      '[]'::jsonb
    ) as rows_json
    from (
      select * from at_risk order by days_since_contact desc nulls first limit 300
    ) capped
  ),
  client_health as (
    select
      (
        select count(*) from public.coaching_clients cl
        where cl.status = 'active'
          and not exists (select 1 from public.coaching_intake_responses ir where ir.client_id = cl.id)
      ) as clients_no_intake,
      (
        select count(*) from public.coaching_clients cl
        where cl.status = 'active'
          and not exists (
            select 1 from public.coaching_programs pr
            where pr.client_id = cl.id and pr.is_template = false
          )
      ) as clients_no_program
  ),

  -- ---------------------------------------------------------------------
  -- Roster funnel (all-time, not windowed — a coach's application-to-first-
  -- payout journey spans months, so truncating it to p_days would be
  -- meaningless). Steps 1-2 sum two disjoint application sources
  -- (coaching_applications has coach_id; coach_partner_applications is the
  -- public marketing form and carries no coach_id at all) — this is a
  -- directional pipeline count, not a strict per-applicant cohort join.
  -- Steps 3-5 are computed directly from coaching_coaches / coaching_clients
  -- / coaching_transactions.
  -- ---------------------------------------------------------------------
  funnel as (
    select
      (
        (select count(*) from public.coaching_applications)
        + (select count(*) from public.coach_partner_applications)
      ) as applications_total,
      (
        (select count(*) from public.coaching_applications where status in ('approved', 'paid'))
        + (select count(*) from public.coach_partner_applications where status = 'approved')
      ) as approved_total,
      (select count(*) from public.coaching_coaches
        where onboarded_at is not null
          and id <> 'a1000000-0000-4000-8000-0000000000f1'::uuid
          and lower(coalesce(handle, '')) <> 'fitfo-pro'
          and lower(coalesce(email, '')) <> 'pro-nutrition@fitfo.app') as onboarded_total,
      (select count(distinct coach_id) from public.coaching_clients
        where coach_id <> 'a1000000-0000-4000-8000-0000000000f1'::uuid) as first_client_total,
      (select count(distinct coach_id) from public.coaching_transactions
        where paid_out_at is not null
          and coach_id <> 'a1000000-0000-4000-8000-0000000000f1'::uuid) as first_payout_total
  ),

  -- ---------------------------------------------------------------------
  -- AI-assist load (company-wide — program_agent_v2_generation_runs.coach_id
  -- is TEXT, see header comment, so this stays ungrouped by coach).
  -- coaching_programs carries no "generated by automation" flag, so a true
  -- automated-vs-human delivery split is NOT derivable from this schema;
  -- only each automation system's own volume/failure rate is (documented
  -- drop — do not present a fabricated "% automated" figure).
  -- ---------------------------------------------------------------------
  ai_assist as (
    select
      (select count(*) from public.coaching_program_generations pg cross join b where pg.created_at >= b.win_start) as legacy_program_generations_window,
      (select count(*) from public.program_agent_v2_generation_runs r cross join b where r.started_at >= b.win_start) as v2_runs_window,
      (select count(*) from public.program_agent_v2_generation_runs r cross join b where r.started_at >= b.win_start and r.status = 'completed') as v2_runs_completed_window,
      (select count(*) from public.program_agent_v2_generation_runs r cross join b where r.started_at >= b.win_start and r.status = 'failed') as v2_runs_failed_window,
      (select count(*) from public.coaching_automation_runs ar cross join b where ar.created_at >= b.win_start) as automation_runs_window,
      (select count(*) from public.coaching_automation_runs ar cross join b where ar.created_at >= b.win_start and ar.status = 'failed') as automation_runs_failed_window,
      (select count(*) from public.coaching_automation_runs ar cross join b where ar.created_at >= b.win_start and ar.status = 'sent') as automation_runs_sent_window,
      (select count(distinct u.session_key) from public.ai_coach_usage u cross join b where u.updated_at >= b.win_start) as ai_coach_sessions_window,
      (select coalesce(sum(u.message_count), 0) from public.ai_coach_usage u cross join b where u.updated_at >= b.win_start) as ai_coach_messages_window
  ),

  -- ---------------------------------------------------------------------
  -- Coach tool engagement — company-wide feature-usage ranking (RankedBars).
  -- A near-zero bar here is a build-or-kill signal for that feature.
  -- ---------------------------------------------------------------------
  tool_usage as (
    select
      (select count(*) from public.coaching_coach_actions ca cross join b where ca.created_at >= b.win_start) as coach_actions_count,
      (select count(*) from public.coaching_coach_voice_notes vn cross join b where vn.created_at >= b.win_start) as voice_notes_count,
      (select count(*) from public.coaching_live_sessions ls cross join b where ls.created_at >= b.win_start) as live_sessions_count,
      (select count(*) from public.coaching_private_calls pc cross join b where pc.created_at >= b.win_start) as private_calls_count
  ),
  tool_usage_json as (
    select jsonb_build_array(
      jsonb_build_object('label', 'Coach actions (moderation/admin)', 'value', tu.coach_actions_count),
      jsonb_build_object('label', 'Voice notes sent', 'value', tu.voice_notes_count),
      jsonb_build_object('label', 'Live sessions hosted', 'value', tu.live_sessions_count),
      jsonb_build_object('label', 'Private calls', 'value', tu.private_calls_count)
    ) as rows_json
    from tool_usage tu
  ),

  -- ---------------------------------------------------------------------
  -- Company-level headline KPIs, derived from per_coach so the numbers can
  -- never drift from what the per-coach table shows.
  -- ---------------------------------------------------------------------
  company as (
    select
      (select count(*) from per_coach) as total_coaches,
      (select count(*) from per_coach where active) as active_coaches,
      (select count(*) from per_coach where active and active_clients = 0) as coaches_zero_clients,
      (
        select count(*) from per_coach
        where active and created_at < (select win_start from b) and coalesce(asof_active_clients, 0) = 0
      ) as prior_coaches_zero_clients,
      -- ::bigint: sum() over a bigint column returns numeric (overflow
      -- safety), which the original `language sql` function's parser could
      -- silently assignment-cast back to this column's declared bigint type.
      -- plpgsql's `return query` instead requires an exact tuple-descriptor
      -- match at runtime (no assignment casts), so this cast — a
      -- consequence of the language change, not a metric definition change
      -- — has to be explicit now.
      (select coalesce(sum(active_clients), 0)::bigint from per_coach) as active_coaching_clients,
      (select coalesce(sum(asof_active_clients), 0)::bigint from per_coach) as prior_active_coaching_clients,
      (select coalesce(sum(new_clients_window), 0)::bigint from per_coach) as new_clients_total,
      (select coalesce(sum(prior_new_clients_window), 0)::bigint from per_coach) as prior_new_clients_total,
      (select coalesce(sum(churned_clients_window), 0)::bigint from per_coach) as churned_clients_total,
      (select coalesce(sum(prior_churned_clients_window), 0)::bigint from per_coach) as prior_churned_clients_total,
      (select coalesce(sum(mrr_cents), 0)::bigint from per_coach) as coaching_mrr_cents,
      (select coalesce(sum(asof_mrr_cents), 0)::bigint from per_coach) as prior_coaching_mrr_cents,
      (
        select round(
          100.0 * sum(churned_clients_window) / nullif(sum(active_clients) + sum(churned_clients_window), 0), 1
        ) from per_coach
      ) as client_churn_rate_pct,
      (
        select round(
          100.0 * sum(prior_churned_clients_window) / nullif(sum(asof_active_clients) + sum(prior_churned_clients_window), 0), 1
        ) from per_coach
      ) as prior_client_churn_rate_pct,
      -- ::numeric: percentile_cont() always returns double precision (even
      -- over a bigint/numeric sort key), while this column is declared
      -- numeric — another exact-match requirement `return query` enforces
      -- that a `language sql` function's parser used to coerce silently.
      (select percentile_cont(0.5) within group (order by active_clients) from per_coach where active)::numeric as median_clients_per_coach,
      (
        select percentile_cont(0.5) within group (order by asof_active_clients)
        from per_coach where active and created_at < (select win_start from b)
      )::numeric as prior_median_clients_per_coach
  )
  select
    w.days as window_days,
    co.total_coaches,
    co.active_coaches,
    co.coaches_zero_clients,
    co.prior_coaches_zero_clients,
    co.active_coaching_clients,
    co.prior_active_coaching_clients,
    co.new_clients_total,
    co.prior_new_clients_total,
    co.churned_clients_total,
    co.prior_churned_clients_total,
    co.coaching_mrr_cents,
    co.prior_coaching_mrr_cents,
    co.client_churn_rate_pct,
    co.prior_client_churn_rate_pct,
    co.median_clients_per_coach,
    co.prior_median_clients_per_coach,
    cc.median_response_seconds,
    cc.prior_median_response_seconds,
    f.applications_total as funnel_applications_total,
    f.approved_total as funnel_approved_total,
    f.onboarded_total as funnel_onboarded_total,
    f.first_client_total as funnel_first_client_total,
    f.first_payout_total as funnel_first_payout_total,
    ch.clients_no_intake,
    ch.clients_no_program,
    art.total as clients_at_risk_total,
    ai.legacy_program_generations_window,
    ai.v2_runs_window,
    ai.v2_runs_completed_window,
    ai.v2_runs_failed_window,
    round(100.0 * ai.v2_runs_failed_window / nullif(ai.v2_runs_completed_window + ai.v2_runs_failed_window, 0), 1) as v2_failure_rate_pct,
    ai.automation_runs_window,
    ai.automation_runs_failed_window,
    round(
      100.0 * ai.automation_runs_failed_window
        / nullif(ai.automation_runs_sent_window + ai.automation_runs_failed_window, 0),
      1
    ) as automation_failure_rate_pct,
    ai.ai_coach_sessions_window,
    ai.ai_coach_messages_window,
    tuj.rows_json as tool_usage_json,
    lr.rows_json as leaderboard_revenue_json,
    lq.rows_json as leaderboard_quality_json,
    pcj.rows_json as coach_table_json,
    pct.total as coach_table_total,
    arj.rows_json as at_risk_json
  from window_days w
  cross join company co
  cross join company_chat cc
  cross join funnel f
  cross join client_health ch
  cross join at_risk_total art
  cross join ai_assist ai
  cross join tool_usage_json tuj
  cross join leaderboard_revenue lr
  cross join leaderboard_quality lq
  cross join per_coach_json pcj
  cross join per_coach_total pct
  cross join at_risk_json arj;
end;
$$;

-- from 221_board_community.sql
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

-- from 222_board_reliability.sql
create or replace function public.board_reliability_metrics(p_days int default 30)
returns table (
  days                              int,
  window_start                     timestamptz,
  prior_window_start                timestamptz,

  -- Client errors / crashes -------------------------------------------------
  errors_total                      bigint,
  prior_errors_total                bigint,
  errors_users_affected             bigint,
  prior_errors_users_affected       bigint,
  active_users_window               bigint,
  prior_active_users_window         bigint,
  crash_free_user_rate              numeric,
  prior_crash_free_user_rate        numeric,
  error_series                      jsonb,
  top_errors                        jsonb,
  errors_by_version                 jsonb,

  -- API health ---------------------------------------------------------------
  api_requests_total                bigint,
  prior_api_requests_total          bigint,
  api_server_errors_total           bigint,
  prior_api_server_errors_total     bigint,
  api_error_rate_pct                numeric,
  prior_api_error_rate_pct          numeric,
  api_health_series                 jsonb,
  api_hours_with_data               bigint,
  api_healthy_hours_pct             numeric,
  prior_api_healthy_hours_pct       numeric,

  -- Push notification delivery funnel -----------------------------------------
  push_scheduled                    bigint,
  push_sent                         bigint,
  push_delivered                    bigint,
  push_opened                       bigint,
  prior_push_scheduled              bigint,
  prior_push_sent                   bigint,
  prior_push_delivered              bigint,
  prior_push_opened                 bigint,
  push_users_total                  bigint,
  push_users_with_token             bigint,
  push_users_without_token_pct      numeric,

  -- Background job health ------------------------------------------------------
  jobs_runs_total                   bigint,
  jobs_failed_total                 bigint,
  jobs_failure_rate_pct             numeric,
  prior_jobs_runs_total             bigint,
  prior_jobs_failed_total           bigint,
  prior_jobs_failure_rate_pct       numeric,
  job_health                        jsonb,

  -- Webhook health -------------------------------------------------------------
  webhook_processed_total           bigint,
  prior_webhook_processed_total     bigint,
  webhook_health                    jsonb
)
language sql
stable
as $$
  with window_days as (
    -- Clamp like community_growth_metrics / board_executive_metrics do.
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      timezone('utc', now())                                      as now_ts,
      timezone('utc', now()) - make_interval(days => w.days)      as win_start,
      timezone('utc', now()) - make_interval(days => 2 * w.days)  as prior_start
    from window_days w
  ),
  day_series as (
    select generate_series(
      date_trunc('day', (select win_start from bounds)),
      date_trunc('day', (select now_ts from bounds)),
      interval '1 day'
    )::date as d
  ),

  -- ---------------------------------------------------------------------
  -- Client errors / crashes (app_error_reports, 139/146)
  -- ---------------------------------------------------------------------
  errors_in_window as (
    select e.id, e.user_id, e.error_type, e.error_message, e.approximate_area,
           e.app_version, e.platform, e.created_at
    from public.app_error_reports e, bounds b
    where e.created_at >= b.win_start and e.created_at < b.now_ts
  ),
  errors_prior as (
    select e.id, e.user_id
    from public.app_error_reports e, bounds b
    where e.created_at >= b.prior_start and e.created_at < b.win_start
  ),
  error_totals as (
    select
      (select count(*) from errors_in_window)::bigint as errors_total,
      (select count(*) from errors_prior)::bigint as prior_errors_total,
      (select count(distinct user_id) from errors_in_window where user_id is not null)::bigint
        as errors_users_affected,
      (select count(distinct user_id) from errors_prior where user_id is not null)::bigint
        as prior_errors_users_affected
  ),
  active_user_bases as (
    -- Total registered users as of each window's end — see header comment
    -- for why this (not user_daily_activity) is the crash-free denominator.
    select
      (select count(*) from public.profiles p, bounds b where p.created_at < b.now_ts)::bigint
        as active_users_window,
      (select count(*) from public.profiles p, bounds b where p.created_at < b.win_start)::bigint
        as prior_active_users_window
  ),
  errors_by_day as (
    select date_trunc('day', created_at)::date as d, count(*) as n
    from errors_in_window
    group by 1
  ),
  error_series_calc as (
    select jsonb_agg(
      jsonb_build_object('label', to_char(ds.d, 'Mon DD'), 'value', coalesce(eb.n, 0))
      order by ds.d
    ) as series
    from day_series ds left join errors_by_day eb on eb.d = ds.d
  ),
  top_errors_ranked as (
    select
      error_type,
      left(coalesce(error_message, ''), 140) as message_sig,
      left(coalesce(approximate_area, 'unknown'), 80) as area,
      coalesce(app_version, 'unknown') as app_version,
      coalesce(platform, 'unknown') as platform,
      count(*)::bigint as occurrences,
      count(distinct user_id)::bigint as users_affected
    from errors_in_window
    group by 1, 2, 3, 4, 5
  ),
  top_errors_limited as (
    select * from top_errors_ranked
    -- Ranked by users affected, not raw count — the correct prioritisation
    -- for a punchlist (an error hitting 500 users once each outranks one
    -- error hitting the same user 500 times).
    order by users_affected desc, occurrences desc
    limit 25
  ),
  errors_by_version_calc as (
    select coalesce(app_version, 'unknown') as app_version,
           count(*)::bigint as occurrences,
           count(distinct user_id)::bigint as users_affected
    from errors_in_window
    group by 1
    order by users_affected desc, occurrences desc
    limit 40
  ),

  -- ---------------------------------------------------------------------
  -- API health (system_health_hourly, 150)
  -- ---------------------------------------------------------------------
  health_in_window as (
    select h.hour_start, h.api_requests, h.api_server_errors
    from public.system_health_hourly h, bounds b
    where h.hour_start >= b.win_start and h.hour_start < b.now_ts
  ),
  health_prior as (
    select h.api_requests, h.api_server_errors
    from public.system_health_hourly h, bounds b
    where h.hour_start >= b.prior_start and h.hour_start < b.win_start
  ),
  api_totals as (
    select
      coalesce((select sum(api_requests) from health_in_window), 0)::bigint as api_requests_total,
      coalesce((select sum(api_requests) from health_prior), 0)::bigint as prior_api_requests_total,
      coalesce((select sum(api_server_errors) from health_in_window), 0)::bigint
        as api_server_errors_total,
      coalesce((select sum(api_server_errors) from health_prior), 0)::bigint
        as prior_api_server_errors_total
  ),
  api_health_by_day as (
    select date_trunc('day', hour_start)::date as d,
           sum(api_requests) as requests,
           sum(api_server_errors) as errors
    from health_in_window
    group by 1
  ),
  api_health_series_calc as (
    select jsonb_agg(
      jsonb_build_object(
        'label', to_char(ds.d, 'Mon DD'),
        'requests', coalesce(hb.requests, 0),
        'errors', coalesce(hb.errors, 0),
        'error_rate', round(100.0 * coalesce(hb.errors, 0) / nullif(coalesce(hb.requests, 0), 0), 2)
      ) order by ds.d
    ) as series
    from day_series ds left join api_health_by_day hb on hb.d = ds.d
  ),
  api_hours_calc as (
    select
      count(*)::bigint as hours_with_data,
      count(*) filter (
        where api_requests = 0 or (api_server_errors::numeric / nullif(api_requests, 0)) <= 0.01
      )::bigint as healthy_hours
    from health_in_window
  ),
  api_hours_prior_calc as (
    select
      count(*)::bigint as hours_with_data,
      count(*) filter (
        where api_requests = 0 or (api_server_errors::numeric / nullif(api_requests, 0)) <= 0.01
      )::bigint as healthy_hours
    from health_prior
  ),

  -- ---------------------------------------------------------------------
  -- Push notification delivery funnel (notification_log 017,
  -- notification_open_events 167, user_push_tokens 016)
  -- ---------------------------------------------------------------------
  push_in_window as (
    select n.id, n.sent_payload, n.expo_response
    from public.notification_log n, bounds b
    where n.sent_at >= b.win_start and n.sent_at < b.now_ts
  ),
  push_prior as (
    select n.id, n.sent_payload, n.expo_response
    from public.notification_log n, bounds b
    where n.sent_at >= b.prior_start and n.sent_at < b.win_start
  ),
  push_calc as (
    select
      count(*)::bigint as scheduled,
      count(*) filter (
        where coalesce(sent_payload ->> 'skipped', '') <> 'no_push_tokens'
          and expo_response is not null
      )::bigint as sent,
      count(*) filter (
        where coalesce(sent_payload ->> 'skipped', '') <> 'no_push_tokens'
          and expo_response is not null
          and exists (
            select 1 from jsonb_array_elements(
              case when jsonb_typeof(expo_response -> 'data') = 'array'
                then expo_response -> 'data' else '[]'::jsonb end
            ) e
            where e ->> 'status' = 'ok'
          )
      )::bigint as delivered
    from push_in_window
  ),
  push_prior_calc as (
    select
      count(*)::bigint as scheduled,
      count(*) filter (
        where coalesce(sent_payload ->> 'skipped', '') <> 'no_push_tokens'
          and expo_response is not null
      )::bigint as sent,
      count(*) filter (
        where coalesce(sent_payload ->> 'skipped', '') <> 'no_push_tokens'
          and expo_response is not null
          and exists (
            select 1 from jsonb_array_elements(
              case when jsonb_typeof(expo_response -> 'data') = 'array'
                then expo_response -> 'data' else '[]'::jsonb end
            ) e
            where e ->> 'status' = 'ok'
          )
      )::bigint as delivered
    from push_prior
  ),
  push_opened_calc as (
    select count(*)::bigint as n
    from public.notification_open_events o, bounds b
    where o.opened_at >= b.win_start and o.opened_at < b.now_ts
  ),
  push_opened_prior_calc as (
    select count(*)::bigint as n
    from public.notification_open_events o, bounds b
    where o.opened_at >= b.prior_start and o.opened_at < b.win_start
  ),
  push_users_calc as (
    select
      (select count(*) from public.profiles)::bigint as users_total,
      (select count(distinct user_id) from public.user_push_tokens)::bigint as users_with_token
  ),

  -- ---------------------------------------------------------------------
  -- Background job health — one row per queue, current window.
  -- ---------------------------------------------------------------------
  job_rows as (
    select 'ingestion_jobs' as queue, j.id::text as id, j.created_at, j.updated_at,
           j.status,
           (j.status in ('complete', 'failed')) as terminal,
           (j.status = 'failed') as failed,
           (j.status not in ('complete', 'failed')) as stuck_candidate,
           case when j.status in ('complete', 'failed')
             then extract(epoch from (j.updated_at - j.created_at)) end as duration_seconds
    from public.ingestion_jobs j
    union all
    select 'coaching_plan_jobs', j.id::text, j.created_at, coalesce(j.delivered_at, j.updated_at),
           j.status,
           (j.status in ('ready', 'failed')),
           (j.status = 'failed'),
           (j.status not in ('ready', 'failed')),
           case when j.status = 'ready'
             then extract(epoch from (j.delivered_at - coalesce(j.started_at, j.created_at))) end
    from public.coaching_plan_jobs j
    union all
    select 'coaching_migration_jobs', j.id::text, j.created_at, j.updated_at,
           j.status,
           (j.status in ('completed', 'failed')),
           (j.status = 'failed'),
           (j.status not in ('completed', 'failed')),
           case when j.status in ('completed', 'failed')
             then extract(epoch from (j.updated_at - j.created_at)) end
    from public.coaching_migration_jobs j
    union all
    select 'coaching_automation_runs', j.id::text, j.created_at, coalesce(j.fired_at, j.created_at),
           j.status,
           (j.status in ('sent', 'skipped', 'failed', 'cancelled')),
           (j.status = 'failed'),
           (j.status = 'pending'),
           case when j.status = 'sent' and j.fired_at is not null
             then extract(epoch from (j.fired_at - j.created_at)) end
    from public.coaching_automation_runs j
    union all
    select 'program_agent_v2_generation_runs', j.id::text, j.started_at,
           coalesce(j.completed_at, j.failed_at, j.started_at),
           j.status,
           (j.status in ('completed', 'failed', 'superseded')),
           (j.status = 'failed'),
           (j.status = 'started'),
           case when j.status in ('completed', 'failed')
             then extract(epoch from (coalesce(j.completed_at, j.failed_at) - j.started_at)) end
    from public.program_agent_v2_generation_runs j
    union all
    select 'content_processing_jobs', j.id::text, j.created_at, coalesce(j.completed_at, j.created_at),
           j.status,
           (j.status in ('completed', 'failed')),
           (j.status = 'failed'),
           (j.status in ('queued', 'running')),
           case when j.status = 'completed' and j.started_at is not null
             then extract(epoch from (j.completed_at - j.started_at)) end
    from public.content_processing_jobs j
  ),
  job_rows_in_window as (
    select r.* from job_rows r, bounds b
    where r.created_at >= b.win_start and r.created_at < b.now_ts
  ),
  job_rows_prior as (
    select r.* from job_rows r, bounds b
    where r.created_at >= b.prior_start and r.created_at < b.win_start
  ),
  job_health_per_queue as (
    select
      queue,
      count(*)::bigint as runs,
      count(*) filter (where failed)::bigint as failed_count,
      percentile_cont(0.5) within group (order by duration_seconds) as median_duration_seconds
    from job_rows_in_window
    group by queue
  ),
  job_stuck_per_queue as (
    -- Oldest still-open job per queue, irrespective of the window — a job
    -- stuck since before the window started is exactly what this is for.
    select distinct on (queue)
      queue, id as oldest_stuck_id, created_at as oldest_stuck_since
    from job_rows
    where stuck_candidate
    order by queue, created_at asc
  ),
  job_health_calc as (
    select jsonb_agg(
      jsonb_build_object(
        'queue', q.queue,
        'runs', coalesce(h.runs, 0),
        'failed', coalesce(h.failed_count, 0),
        'failure_rate_pct', round(
          100.0 * coalesce(h.failed_count, 0) / nullif(coalesce(h.runs, 0), 0), 2
        ),
        'median_duration_seconds', round(h.median_duration_seconds::numeric, 1),
        'oldest_stuck_id', s.oldest_stuck_id,
        'oldest_stuck_hours', round(
          (extract(epoch from ((select now_ts from bounds) - s.oldest_stuck_since)) / 3600.0)::numeric, 1
        )
      ) order by coalesce(h.runs, 0) desc, q.queue
    ) as rows
    from (
      -- Explicit list (not "distinct queue from job_rows") so a queue with
      -- zero rows ever still reports as 0 runs instead of vanishing.
      values
        ('ingestion_jobs'), ('coaching_plan_jobs'), ('coaching_migration_jobs'),
        ('coaching_automation_runs'), ('program_agent_v2_generation_runs'),
        ('content_processing_jobs')
    ) as q(queue)
    left join job_health_per_queue h on h.queue = q.queue
    left join job_stuck_per_queue s on s.queue = q.queue
  ),
  jobs_totals as (
    select
      coalesce(sum(runs), 0)::bigint as runs_total,
      coalesce(sum(failed_count), 0)::bigint as failed_total
    from job_health_per_queue
  ),
  jobs_totals_prior as (
    select
      count(*)::bigint as runs_total,
      count(*) filter (where failed)::bigint as failed_total
    from job_rows_prior
  ),

  -- ---------------------------------------------------------------------
  -- Webhook health (coaching_stripe_events, 036/045) — see header comment
  -- for why this is the only inbound webhook this can measure.
  -- ---------------------------------------------------------------------
  webhook_in_window as (
    select e.type
    from public.coaching_stripe_events e, bounds b
    where e.received_at >= b.win_start and e.received_at < b.now_ts
  ),
  webhook_prior as (
    select e.id
    from public.coaching_stripe_events e, bounds b
    where e.received_at >= b.prior_start and e.received_at < b.win_start
  ),
  webhook_by_type as (
    select type, count(*)::bigint as n
    from webhook_in_window
    group by type
    order by n desc
    limit 30
  ),
  webhook_health_calc as (
    select jsonb_agg(
      jsonb_build_object('provider', 'stripe_coaching', 'event_type', type, 'processed_count', n)
      order by n desc
    ) as rows
    from webhook_by_type
  )

  select
    (select days from window_days),
    (select win_start from bounds),
    (select prior_start from bounds),

    et.errors_total,
    et.prior_errors_total,
    et.errors_users_affected,
    et.prior_errors_users_affected,
    ab.active_users_window,
    ab.prior_active_users_window,
    round(
      100.0 * greatest(ab.active_users_window - et.errors_users_affected, 0)
        / nullif(ab.active_users_window, 0), 2
    ) as crash_free_user_rate,
    round(
      100.0 * greatest(ab.prior_active_users_window - et.prior_errors_users_affected, 0)
        / nullif(ab.prior_active_users_window, 0), 2
    ) as prior_crash_free_user_rate,
    (select series from error_series_calc),
    (select jsonb_agg(jsonb_build_object(
       'error_type', error_type, 'message_sig', message_sig, 'area', area,
       'app_version', app_version, 'platform', platform,
       'occurrences', occurrences, 'users_affected', users_affected
     ) order by users_affected desc, occurrences desc) from top_errors_limited),
    (select jsonb_agg(jsonb_build_object(
       'app_version', app_version, 'occurrences', occurrences, 'users_affected', users_affected
     ) order by users_affected desc, occurrences desc) from errors_by_version_calc),

    at.api_requests_total,
    at.prior_api_requests_total,
    at.api_server_errors_total,
    at.prior_api_server_errors_total,
    round(100.0 * at.api_server_errors_total / nullif(at.api_requests_total, 0), 3),
    round(100.0 * at.prior_api_server_errors_total / nullif(at.prior_api_requests_total, 0), 3),
    (select series from api_health_series_calc),
    ah.hours_with_data,
    round(100.0 * ah.healthy_hours / nullif(ah.hours_with_data, 0), 2),
    round(100.0 * ahp.healthy_hours / nullif(ahp.hours_with_data, 0), 2),

    pc.scheduled,
    pc.sent,
    pc.delivered,
    (select n from push_opened_calc),
    ppc.scheduled,
    ppc.sent,
    ppc.delivered,
    (select n from push_opened_prior_calc),
    puc.users_total,
    puc.users_with_token,
    round(100.0 * (puc.users_total - puc.users_with_token) / nullif(puc.users_total, 0), 2),

    jt.runs_total,
    jt.failed_total,
    round(100.0 * jt.failed_total / nullif(jt.runs_total, 0), 2),
    jtp.runs_total,
    jtp.failed_total,
    round(100.0 * jtp.failed_total / nullif(jtp.runs_total, 0), 2),
    (select rows from job_health_calc),

    (select count(*) from webhook_in_window)::bigint,
    (select count(*) from webhook_prior)::bigint,
    (select rows from webhook_health_calc)

  from error_totals et
  cross join active_user_bases ab
  cross join api_totals at
  cross join api_hours_calc ah
  cross join api_hours_prior_calc ahp
  cross join push_calc pc
  cross join push_prior_calc ppc
  cross join push_users_calc puc
  cross join jobs_totals jt
  cross join jobs_totals_prior jtp;
$$;

-- from 223_board_daily.sql
create or replace function public.board_daily_metrics(p_days int default 30)
returns table (
  days                            int,
  window_start                    date,
  window_end                      date,

  daily_rows                      jsonb,

  -- Stripe (coaching) fixed-lookback KPIs — deliberately INDEPENDENT of
  -- p_days (the 30d/MTD comparisons must mean the same thing regardless of
  -- what window the ledger table/BarSeries are showing).
  stripe_yesterday_cents          bigint,
  stripe_prior_yesterday_cents    bigint,
  stripe_today_so_far_cents       bigint,
  stripe_avg7d_cents              numeric,
  stripe_prior_avg7d_cents        numeric,
  stripe_total30d_cents           bigint,
  stripe_prior_total30d_cents     bigint,
  stripe_mtd_cents                bigint,
  stripe_prior_mtd_cents          bigint,

  -- Community-attributed subset + Unattributed remainder, scoped to the
  -- selected p_days window (these DO follow p_days, unlike the Stripe KPIs
  -- above — the per-community table is meant to explain the ledger's
  -- "Community $" column for the same window it's showing).
  community_yesterday_cents       bigint,
  community_window_cents          bigint,
  unattributed_yesterday_cents    bigint,
  unattributed_window_cents       bigint,
  unattributed_txn_count_window   bigint,

  community_revenue_rows          jsonb,
  communities_by_revenue_total    int,

  community_join_rows             jsonb,
  communities_by_joins_total      int,

  cancellation_reasons            jsonb,
  cancellation_reasons_total      bigint
)
language sql
stable
as $$
  with window_days as (
    select greatest(1, least(coalesce(p_days, 30), 9999))::int as days
  ),
  bounds as (
    select
      w.days,
      (timezone('utc', now()))::date                      as today,
      (timezone('utc', now()))::date - (w.days - 1)        as spine_start,
      (timezone('utc', now()))::date - 1                   as yesterday,
      (timezone('utc', now()))::date - 2                   as day_before_yesterday,
      date_trunc('month', timezone('utc', now()))::date    as month_start
    from window_days w
  ),
  spine as (
    select gs::date as day
    from bounds b, generate_series(b.spine_start, b.today, interval '1 day') as gs
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- Communities (creator identity) + attribution maps.
  -- ─────────────────────────────────────────────────────────────────────
  communities as (
    select
      cc.id,
      cc.name,
      cc.coach_id,
      cc.offer_id,
      cc.is_default,
      coalesce(co.brand_name, co.name, co.handle, 'Unknown') as coach_name,
      co.handle as coach_handle
    from public.coaching_communities cc
    join public.coaching_coaches co on co.id = cc.coach_id
    where cc.status = 'active'
  ),
  community_by_offer as (
    select distinct on (offer_id) offer_id, id as community_id
    from public.coaching_communities
    where offer_id is not null and status = 'active'
    order by offer_id, created_at
  ),
  community_by_coach_default as (
    select coach_id, id as community_id
    from public.coaching_communities
    where is_default = true and status = 'active'
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- Stripe (coaching) transactions: real money only, community-attributed.
  -- ─────────────────────────────────────────────────────────────────────
  stripe_txn as (
    select
      t.id,
      t.created_at,
      t.coach_id,
      t.offer_id,
      greatest(t.gross_cents - t.refunded_cents, 0) as net_gross_cents,
      coalesce(cbo.community_id, cbcd.community_id) as community_id
    from public.coaching_transactions t
    left join community_by_offer cbo on cbo.offer_id = t.offer_id
    left join community_by_coach_default cbcd on cbcd.coach_id = t.coach_id
    where lower(t.currency) = 'usd'
      and t.status in ('paid', 'partially_refunded')
  ),
  stripe_txn_window as (
    select st.* from stripe_txn st, bounds b
    where st.created_at >= b.spine_start and st.created_at < b.today + 1
  ),

  -- ─── per-day Stripe / community / unattributed ─────────────────────────
  stripe_daily as (
    select
      s.day,
      coalesce(sum(st.net_gross_cents), 0)::bigint as gross_cents,
      count(st.id)::bigint as sales_count,
      coalesce(sum(st.net_gross_cents) filter (where st.community_id is not null), 0)::bigint as community_cents,
      coalesce(sum(st.net_gross_cents) filter (where st.community_id is null), 0)::bigint as unattributed_cents
    from spine s
    left join stripe_txn_window st on st.created_at >= s.day and st.created_at < s.day + 1
    group by s.day
  ),

  -- ─── per-day user metrics ───────────────────────────────────────────────
  new_users_daily as (
    select s.day, count(p.id)::bigint as n
    from spine s
    left join public.profiles p on p.created_at >= s.day and p.created_at < s.day + 1
    group by s.day
  ),
  dau_daily as (
    select s.day, count(distinct a.user_id)::bigint as n
    from spine s
    left join public.user_daily_activity a on a.activity_date = s.day
    group by s.day
  ),
  real_workouts as (
    select cw.id, cw.user_id, cw.completed_at
    from public.completed_workouts cw
    where not (
      coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
      or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
    )
  ),
  first_real_workout as (
    select user_id, min(completed_at) as first_at
    from real_workouts
    group by user_id
  ),
  workouts_daily as (
    select s.day, count(rw.id)::bigint as n
    from spine s
    left join real_workouts rw on rw.completed_at >= s.day and rw.completed_at < s.day + 1
    group by s.day
  ),
  activated_daily as (
    select s.day, count(frw.user_id)::bigint as n
    from spine s
    left join first_real_workout frw on frw.first_at >= s.day and frw.first_at < s.day + 1
    group by s.day
  ),

  -- ─── per-day churn metrics (reuses board_churn_metrics's definitions) ──
  cancellations_daily as (
    select s.day, count(cf.id)::bigint as n
    from spine s
    left join public.cancellation_feedback cf
      on cf.created_at >= s.day and cf.created_at < s.day + 1
      and coalesce(cf.wants_cancellation, true) = true
    group by s.day
  ),
  pro_churn_events as (
    select
      s.user_id,
      coalesce(s.cancelled_at, s.current_period_end_at, s.last_event_at, s.updated_at) as churned_at
    from public.subscription_state s
    where s.status in ('cancelled', 'expired')
      and coalesce(s.period_type, 'normal') <> 'trial'
      and not (
        s.status = 'cancelled'
        and s.current_period_end_at is not null
        and s.current_period_end_at > timezone('utc', now())
      )
  ),
  coaching_churn_events as (
    select
      e.profile_id as user_id,
      coalesce(e.revoked_at, e.cancel_requested_at, e.updated_at) as churned_at
    from public.coaching_entitlements e
    where e.granted_at is not null
      and not e.access_active
      and e.status not in ('pending')
  ),
  all_churn as (
    select churned_at from pro_churn_events where churned_at is not null
    union all
    select churned_at from coaching_churn_events where churned_at is not null
  ),
  churned_daily as (
    select s.day, count(ac.churned_at)::bigint as n
    from spine s
    left join all_churn ac on ac.churned_at >= s.day and ac.churned_at < s.day + 1
    group by s.day
  ),
  new_subs_daily as (
    select
      s.day,
      (
        coalesce((select count(*) from public.subscription_state ss
                  where ss.created_at >= s.day and ss.created_at < s.day + 1), 0)
        + coalesce((select count(*) from public.coaching_entitlements ee
                    where ee.granted_at >= s.day and ee.granted_at < s.day + 1), 0)
      )::bigint as n
    from spine s
  ),

  -- ─── per-day community joins (item 6) ──────────────────────────────────
  community_joins_daily as (
    select s.day, count(cm.id)::bigint as n
    from spine s
    left join public.coaching_community_members cm
      on cm.created_at >= s.day and cm.created_at < s.day + 1
      and cm.role = 'client'
    group by s.day
  ),

  -- ─── per-day failed payments ────────────────────────────────────────────
  -- Coaching (Stripe): coaching_stripe_events (036_coaching_schema.sql,
  -- "R30z: Stripe event idempotency table") logs EVERY webhook event's `type`
  -- + `received_at` — a real per-event log, unlike most of this schema's
  -- current-state mirrors — so `invoice.payment_failed` events are a genuine
  -- daily count, not a proxy.
  -- RevenueCat (app subs): there is no equivalent event log; subscription_state
  -- is a current-state mirror (one row per user, overwritten on every
  -- webhook), so `last_event_type = 'BILLING_ISSUE'` bucketed by
  -- `last_event_at` only reflects each user's MOST RECENT event — a second
  -- billing failure for the same user before another event supersedes it is
  -- invisible. This under-counts repeat failures; documented in the UI
  -- definition rather than hidden.
  failed_payments_daily as (
    select
      s.day,
      (
        coalesce((select count(*) from public.coaching_stripe_events cse
                  where cse.type = 'invoice.payment_failed'
                    and cse.received_at >= s.day and cse.received_at < s.day + 1), 0)
        + coalesce((select count(*) from public.subscription_state ss
                    where ss.last_event_type = 'BILLING_ISSUE'
                      and ss.last_event_at >= s.day and ss.last_event_at < s.day + 1), 0)
      )::bigint as n
    from spine s
  ),

  daily_combined as (
    select
      s.day,
      coalesce(sd.gross_cents, 0)          as stripe_gross_cents,
      coalesce(sd.sales_count, 0)          as stripe_sales_count,
      coalesce(sd.community_cents, 0)      as community_gross_cents,
      coalesce(sd.unattributed_cents, 0)   as unattributed_gross_cents,
      coalesce(nu.n, 0)                    as new_users,
      coalesce(dd.n, 0)                    as dau,
      coalesce(act.n, 0)                   as activated,
      coalesce(wd.n, 0)                    as workouts,
      coalesce(cd.n, 0)                    as cancellations,
      coalesce(chd.n, 0)                   as churned_subs,
      coalesce(nsd.n, 0)                   as new_subs,
      coalesce(nsd.n, 0) - coalesce(chd.n, 0) as net_subs,
      coalesce(cjd.n, 0)                   as community_joins,
      coalesce(fpd.n, 0)                   as failed_payments
    from spine s
    left join stripe_daily sd on sd.day = s.day
    left join new_users_daily nu on nu.day = s.day
    left join dau_daily dd on dd.day = s.day
    left join activated_daily act on act.day = s.day
    left join workouts_daily wd on wd.day = s.day
    left join cancellations_daily cd on cd.day = s.day
    left join churned_daily chd on chd.day = s.day
    left join new_subs_daily nsd on nsd.day = s.day
    left join community_joins_daily cjd on cjd.day = s.day
    left join failed_payments_daily fpd on fpd.day = s.day
  ),
  daily_rows_agg as (
    select jsonb_agg(
      jsonb_build_object(
        'date', to_char(day, 'YYYY-MM-DD'),
        'stripe_gross_cents', stripe_gross_cents,
        'stripe_sales_count', stripe_sales_count,
        'community_gross_cents', community_gross_cents,
        'unattributed_gross_cents', unattributed_gross_cents,
        'new_users', new_users,
        'dau', dau,
        'activated', activated,
        'workouts', workouts,
        'cancellations', cancellations,
        'churned_subs', churned_subs,
        'new_subs', new_subs,
        'net_subs', net_subs,
        'community_joins', community_joins,
        'failed_payments', failed_payments
      ) order by day
    ) as arr
    from daily_combined
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- Stripe fixed-lookback KPIs (yesterday / today-so-far / 7d avg / 30d /
  -- MTD), independent of p_days.
  -- ─────────────────────────────────────────────────────────────────────
  stripe_all as (
    select t.created_at, greatest(t.gross_cents - t.refunded_cents, 0) as net_cents
    from public.coaching_transactions t
    where lower(t.currency) = 'usd' and t.status in ('paid', 'partially_refunded')
  ),
  stripe_fixed as (
    select
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.yesterday and created_at < b.today), 0)::bigint as yesterday_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.day_before_yesterday and created_at < b.yesterday), 0)::bigint as prior_yesterday_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.today), 0)::bigint as today_so_far_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.today - 7 and created_at < b.today), 0)::numeric as last7_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.today - 14 and created_at < b.today - 7), 0)::numeric as prior7_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.today - 30 and created_at < b.today), 0)::bigint as last30_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.today - 60 and created_at < b.today - 30), 0)::bigint as prior30_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= b.month_start), 0)::bigint as mtd_cents,
      coalesce((select sum(net_cents) from stripe_all, bounds b
                where created_at >= (b.month_start - interval '1 month')
                  and created_at < (b.month_start - interval '1 month')
                    + ((b.today - b.month_start + 1) || ' days')::interval), 0)::bigint as prior_mtd_cents
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- Community revenue summary + Unattributed, scoped to p_days window.
  -- ─────────────────────────────────────────────────────────────────────
  community_revenue_totals as (
    select
      st.community_id,
      coalesce(sum(st.net_gross_cents), 0)::bigint as window_cents,
      coalesce(sum(st.net_gross_cents) filter (
        where st.created_at >= (select yesterday from bounds) and st.created_at < (select today from bounds)
      ), 0)::bigint as yesterday_cents
    from stripe_txn_window st
    where st.community_id is not null
    group by st.community_id
  ),
  community_members_agg as (
    select
      cm.community_id,
      count(*) filter (where cm.status = 'active')::bigint as members_total,
      count(*) filter (where cm.created_at >= b.today)::bigint as joined_today,
      count(*) filter (where cm.created_at >= b.today - 6)::bigint as joined_7d,
      count(*) filter (where cm.created_at >= b.spine_start)::bigint as joined_window
    from public.coaching_community_members cm, bounds b
    where cm.role = 'client'
    group by cm.community_id
  ),
  community_paying as (
    select
      cm.community_id,
      count(distinct cm.client_id)::bigint as paying_members,
      count(distinct cm.client_id) filter (where cm.created_at >= b.spine_start)::bigint as paying_joiners_window
    from public.coaching_community_members cm, bounds b
    where cm.role = 'client'
      and cm.client_id is not null
      and exists (
        select 1 from public.coaching_entitlements e
        where e.client_id = cm.client_id and e.access_active = true
      )
    group by cm.community_id
  ),
  community_joiners_all as (
    -- Denominator for converted_share_pct: ALL distinct joining clients in
    -- the window (paying or not), not just the paying subset above.
    select
      cm.community_id,
      count(distinct cm.client_id) filter (where cm.created_at >= b.spine_start)::bigint as joiners_window_distinct
    from public.coaching_community_members cm, bounds b
    where cm.role = 'client' and cm.client_id is not null
    group by cm.community_id
  ),
  community_revenue_ranked as (
    select
      c.id, c.name, c.coach_name, c.coach_handle, c.is_default,
      coalesce(crt.window_cents, 0) as window_cents,
      coalesce(crt.yesterday_cents, 0) as yesterday_cents,
      coalesce(cma.members_total, 0) as members_total,
      coalesce(cpp.paying_members, 0) as paying_members
    from communities c
    left join community_revenue_totals crt on crt.community_id = c.id
    left join community_members_agg cma on cma.community_id = c.id
    left join community_paying cpp on cpp.community_id = c.id
  ),
  community_revenue_top as (
    select * from community_revenue_ranked
    where window_cents > 0
    order by window_cents desc
    limit 50
  ),
  community_revenue_daily_src as (
    select community_id, created_at::date as day, sum(net_gross_cents) as cents
    from stripe_txn_window
    where community_id in (select id from community_revenue_top)
    group by community_id, created_at::date
  ),
  community_revenue_sparklines as (
    select
      t.id as community_id,
      jsonb_agg(coalesce(d.cents, 0) order by s.day) as spark
    from community_revenue_top t
    cross join spine s
    left join community_revenue_daily_src d on d.community_id = t.id and d.day = s.day
    group by t.id
  ),
  community_revenue_rows_agg as (
    select jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'coach_name', t.coach_name,
        'coach_handle', t.coach_handle,
        'is_default', t.is_default,
        'revenue_window_cents', t.window_cents,
        'revenue_yesterday_cents', t.yesterday_cents,
        'members_total', t.members_total,
        'paying_members', t.paying_members,
        'revenue_sparkline', coalesce(sp.spark, '[]'::jsonb)
      ) order by t.window_cents desc
    ) as arr
    from community_revenue_top t
    left join community_revenue_sparklines sp on sp.community_id = t.id
  ),
  communities_by_revenue_total_agg as (
    select count(*)::int as n from community_revenue_ranked where window_cents > 0
  ),
  unattributed_agg as (
    select
      coalesce(sum(st.net_gross_cents) filter (
        where st.created_at >= (select yesterday from bounds) and st.created_at < (select today from bounds)
      ), 0)::bigint as yesterday_cents,
      coalesce(sum(st.net_gross_cents), 0)::bigint as window_cents,
      count(*)::bigint as txn_count
    from stripe_txn_window st
    where st.community_id is null
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- Community joins summary (item 6), scoped to p_days window.
  -- ─────────────────────────────────────────────────────────────────────
  community_join_ranked as (
    select
      c.id, c.name, c.coach_name, c.coach_handle,
      coalesce(cma.members_total, 0) as members_total,
      coalesce(cma.joined_today, 0) as joined_today,
      coalesce(cma.joined_7d, 0) as joined_7d,
      coalesce(cma.joined_window, 0) as joined_window,
      coalesce(cpp.paying_joiners_window, 0) as paying_joiners_window,
      coalesce(cja.joiners_window_distinct, 0) as joiners_window_distinct
    from communities c
    left join community_members_agg cma on cma.community_id = c.id
    left join community_paying cpp on cpp.community_id = c.id
    left join community_joiners_all cja on cja.community_id = c.id
  ),
  community_join_top as (
    select * from community_join_ranked
    where joined_window > 0
    order by joined_window desc
    limit 50
  ),
  community_join_daily_src as (
    select cm.community_id, cm.created_at::date as day, count(*) as n
    from public.coaching_community_members cm
    where cm.role = 'client'
      and cm.community_id in (select id from community_join_top)
    group by cm.community_id, cm.created_at::date
  ),
  community_join_sparklines as (
    select
      t.id as community_id,
      jsonb_agg(coalesce(d.n, 0) order by s.day) as spark
    from community_join_top t
    cross join spine s
    left join community_join_daily_src d on d.community_id = t.id and d.day = s.day
    group by t.id
  ),
  community_join_rows_agg as (
    select jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'coach_name', t.coach_name,
        'coach_handle', t.coach_handle,
        'members_total', t.members_total,
        'joined_today', t.joined_today,
        'joined_7d', t.joined_7d,
        'joined_window', t.joined_window,
        'converted_share_pct', round(
          100.0 * t.paying_joiners_window / nullif(t.joiners_window_distinct, 0), 1
        ),
        'join_sparkline', coalesce(sp.spark, '[]'::jsonb)
      ) order by t.joined_window desc
    ) as arr
    from community_join_top t
    left join community_join_sparklines sp on sp.community_id = t.id
  ),
  communities_by_joins_total_agg as (
    select count(*)::int as n from community_join_ranked where joined_window > 0
  ),

  -- ─────────────────────────────────────────────────────────────────────
  -- Cancellation reasons for the window (F) — same reason_code normalization
  -- as board_churn_metrics, scoped to p_days instead of a fixed 30.
  -- ─────────────────────────────────────────────────────────────────────
  feedback_window as (
    select
      cf.id,
      coalesce(nullif(btrim(cf.reason_code), ''), 'uncategorized') as code
    from public.cancellation_feedback cf, bounds b
    where cf.created_at >= b.spine_start and cf.created_at < b.today + 1
      and coalesce(cf.wants_cancellation, true) = true
  ),
  reason_counts as (
    select code, count(*) as n from feedback_window group by code
  ),
  reason_total as (
    select count(*) as n from feedback_window
  ),
  cancellation_reasons_agg as (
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
          from (select * from reason_counts order by n desc limit 10) top10
        ),
        '[]'::jsonb
      ) as arr
  )

  select
    (select days from window_days),
    (select spine_start from bounds),
    (select today from bounds),

    (select arr from daily_rows_agg),

    (select yesterday_cents from stripe_fixed),
    (select prior_yesterday_cents from stripe_fixed),
    (select today_so_far_cents from stripe_fixed),
    round((select last7_cents from stripe_fixed) / 7.0, 2),
    round((select prior7_cents from stripe_fixed) / 7.0, 2),
    (select last30_cents from stripe_fixed),
    (select prior30_cents from stripe_fixed),
    (select mtd_cents from stripe_fixed),
    (select prior_mtd_cents from stripe_fixed),

    coalesce((select sum(yesterday_cents) from community_revenue_totals), 0),
    coalesce((select sum(window_cents) from community_revenue_totals), 0),
    coalesce((select yesterday_cents from unattributed_agg), 0),
    coalesce((select window_cents from unattributed_agg), 0),
    coalesce((select txn_count from unattributed_agg), 0),

    coalesce((select arr from community_revenue_rows_agg), '[]'::jsonb)
      || jsonb_build_array(
        jsonb_build_object(
          'id', 'unattributed',
          'name', 'Unattributed',
          'coach_name', null,
          'coach_handle', null,
          'is_default', null,
          'revenue_window_cents', coalesce((select window_cents from unattributed_agg), 0),
          'revenue_yesterday_cents', coalesce((select yesterday_cents from unattributed_agg), 0),
          'members_total', null,
          'paying_members', null,
          'revenue_sparkline', '[]'::jsonb
        )
      ),
    coalesce((select n from communities_by_revenue_total_agg), 0),

    coalesce((select arr from community_join_rows_agg), '[]'::jsonb),
    coalesce((select n from communities_by_joins_total_agg), 0),

    (select arr from cancellation_reasons_agg),
    (select n from reason_total);
$$;

