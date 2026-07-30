-- Admin data board — THE DAILY LEDGER (default tab).
--
-- One row per UTC calendar day, spanning a trailing p_days window, answering
-- five of the CEO's six daily asks in a single table plus per-provider,
-- per-community, and churn detail blocks:
--   1) Daily RevenueCat sales      -> NOT in this function. RevenueCat has no
--      per-purchase ledger table in Postgres at all: revenuecat_users and
--      subscription_state (017/024) are both CURRENT-STATE MIRRORS, one row
--      per user, overwritten in place on every webhook — exactly the same
--      limitation 212_community_growth_metrics.sql documented for
--      user_app_activity ("cannot answer 'how many distinct X on day Y'
--      retroactively"). There is no historical daily revenue table to query.
--      The only real daily RC $ signal is RevenueCat's own Charts API
--      (v2/projects/{id}/metrics/revenue), which app.services.board_daily.py
--      calls once per day (bounded, best-effort, never raises) — genuinely
--      measured numbers, not derived from anything in this migration.
--   2) Daily Stripe sales (coaching)   -> daily_rows[].stripe_gross_cents
--   3) Daily community-specific sales  -> daily_rows[].community_gross_cents
--      + community_revenue_rows (attribution path documented below)
--   4) Daily user metrics              -> daily_rows[].new_users / dau / workouts
--   5) Daily churn metrics             -> daily_rows[].cancellations /
--      churned_subs / net_subs / failed_payments + cancellation_reasons
--   6) Joins per creator community     -> daily_rows[].community_joins +
--      community_join_rows
--
-- Money: coaching_transactions.gross_cents / refunded_cents are integer
-- CENTS (verified against sql/048_coaching_transactions.sql's own comment
-- and reused identically by sql/219_board_monetization.sql). Every dollar
-- figure this function returns is in cents; RevenueCat cents are added by
-- the Python layer using the same cents convention (see admin_revenuecat_metrics
-- _money_metric_to_cents). Real money only: filtered to lower(currency)='usd'
-- and status in ('paid','partially_refunded') — refunded_cents is netted out
-- of gross so a fully-refunded charge contributes zero, and a fully-'refunded'
-- status row is excluded outright. There is no test-mode flag on
-- coaching_transactions (see 219's header for the same caveat) so a stray
-- test-key row cannot be excluded at the SQL layer; in practice each
-- environment uses a single live/test Stripe key.
--
-- Day bucketing: ONE rule everywhere in this function — the UTC calendar day
-- of timezone('utc', now()), matching user_daily_activity.activity_date
-- (212_community_growth_metrics.sql). The window spans p_days days ending
-- TODAY (today is included as a partial, still-accumulating day — that's
-- what "today so far" means in the per-provider KPI blocks). Comparisons use
-- the same `col >= day and col < day + 1` idiom against timestamptz columns
-- that 212/214/219 already rely on, which is correct on this database
-- because its session timezone is UTC (Supabase default) — not re-litigated
-- here, just followed.
--
-- Community-specific sales attribution path (item 3, no other board section
-- owns this): coaching_transactions.coach_id/offer_id -> coaching_communities.
-- A transaction is attributed to a community by, in order: (a) an exact
-- coaching_communities.offer_id match (a community tied to that specific
-- offer), else (b) the coach's default community (is_default = true). A
-- transaction from a coach with NEITHER a matching offer-community NOR a
-- default community row lands in `unattributed_*_cents` / the synthetic
-- "Unattributed" row appended to community_revenue_rows — never dropped,
-- never spread across the coaches that DO have a community.
--
-- Community joins (item 6, no other owner): coaching_community_members rows
-- with role = 'client' (excludes 'coach'/'owner'/'assistant' staff rows,
-- which are not "joins" in the growth sense), bucketed by created_at.
-- "Paying" = the joining client_id has ANY coaching_entitlements row with
-- access_active = true (not necessarily tied to that specific community's
-- offer — coaching_entitlements has no community_id column to join tighter
-- than that).
--
-- Churn events reuse board_churn_metrics's exact definitions (216_board_churn.sql)
-- bucketed per day instead of summed over the window, so this ledger's
-- "Churned subs" agrees with the Churn section's window total by construction.
-- "Net subs" = new subs (subscription_state row creation = INITIAL_PURCHASE,
-- or coaching_entitlements.granted_at = a real grant event) minus churned
-- subs for that day.
--
-- "Activated" = users whose FIRST-EVER real (non rest_day / streak_freeze /
-- admin_streak_restore) completed_workouts row falls on that day — same
-- real-workout filter as 218_board_engagement.sql's `is_real` predicate, so
-- workout counts agree across board sections.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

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

comment on function public.board_daily_metrics(int) is
  'Admin data board — Daily ledger: one row per UTC calendar day (daily_rows, oldest->newest) covering Stripe/community/user/churn/join series, plus fixed-lookback Stripe KPIs (yesterday/7d/30d/MTD, independent of p_days), per-community revenue attribution with an explicit Unattributed remainder, per-community join counts, and window cancellation reasons. RevenueCat daily $ is NOT computed here (no per-purchase ledger exists in Postgres) — app.services.board_daily.py fetches it separately from the RevenueCat Charts API. Trailing p_days window (default 30, clamped 1-365), today included as a partial day.';

revoke all on function public.board_daily_metrics(int) from public;
grant execute on function public.board_daily_metrics(int) to service_role;
