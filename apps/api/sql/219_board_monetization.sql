-- Admin data board — Monetization section: coaching GMV/take, coaching MRR
-- movement, RevenueCat/coaching plan performance, trial conversion, refunds,
-- promo/discount load, and escrow position.
--
-- Deliberately does NOT recompute what already has a correct, working
-- service: RevenueCat MRR/ARR/active-trials comes from
-- app.services.admin_revenuecat_metrics.get_revenuecat_business_metrics()
-- (RC Charts API, snapshot), and coaching-Stripe MRR/ARR/volume/balance comes
-- from app.services.admin_stripe_metrics.get_stripe_business_metrics()
-- (Stripe Analytics API, snapshot). Both are point-in-time snapshots with no
-- history table behind them, so this RPC cannot produce a "prior period" for
-- those two numbers either — board_monetization.py leaves prior_* null there
-- and says why in the Kpi definition, rather than fabricating a delta.
--
-- What THIS function computes from tables that DO carry a timestamped event
-- log, so a true trailing-window (and prior-window) aggregate is possible:
--   - coaching_transactions   -> GMV, refunds, revenue time series, by-provider split
--   - coaching_entitlements   -> coaching MRR level + new/churned MRR movement
--                                (granted_at / revoked_at are real events;
--                                expansion/contraction CANNOT be isolated —
--                                entitlements have no price-change history, so
--                                a plan upgrade just looks like churn on the
--                                old offer + new on the new one)
--   - coaching_offers         -> plan/price-point performance table
--   - subscription_state      -> RevenueCat trial -> paid funnel (this table,
--                                not revenuecat_users, carries trial_start_at
--                                / trial_end_at / current_period_start_at)
--   - coaching_promo_codes / coaching_promo_redemptions / admin_managed_codes
--     / coaching_manual_tier_grants -> discount + free-grant load
--   - coaching_payment_allocations -> escrow held / on_hold / released / failed
--
-- Money handling: every *_cents column read here is already an integer minor
-- unit (verified against the migration that created it — see the comment
-- above each block below). Everything is normalized to CENTS in this
-- function's output; the Python service does not re-derive units.
--
-- Real money only: coaching_webhook_handlers._record_transaction() early-
-- returns on gross_cents <= 0, so coaching_transactions never contains a $0
-- intro/trial row — no separate "exclude $0 grants" filter is needed here.
-- All cents sums are additionally filtered to lower(currency) = 'usd' so a
-- stray non-USD row can never silently corrupt a total (FitFo is USD-only
-- today; a non-usd transaction, if one ever appears, is dropped from the
-- totals rather than mixed in).
--
-- No test-mode flag exists on coaching_transactions / coaching_entitlements
-- (coaching_clients.is_test belongs to a different, legacy client-tier
-- system and is not joinable to these rows), so test-mode Stripe payments
-- cannot be excluded at the SQL layer. In practice COACHING_STRIPE_SECRET_KEY
-- is a single live/test key per environment, so this is a non-issue in
-- production; flagged here rather than silently assumed.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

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

comment on function public.board_monetization_metrics(int) is
  'Admin data board Monetization section: coaching GMV/refunds/take, coaching MRR level + new/churned movement (no expansion/contraction signal — see function header), RevenueCat trial->paid funnel (subscription_state), plan/price-point performance (coaching_offers + RevenueCat products), promo/discount/free-grant load, and escrow position. Trailing p_days window (default 30, clamped 1-365) with an equal-length prior window where the schema supports one. RevenueCat/coaching-Stripe MRR snapshots and ARPU/LTV are computed in board_monetization.py by calling admin_revenuecat_metrics / admin_stripe_metrics directly, not duplicated here.';

revoke all on function public.board_monetization_metrics(int) from public;
grant execute on function public.board_monetization_metrics(int) to service_role;
