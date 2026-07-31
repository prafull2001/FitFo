-- Per-coach MRR and ARPU — sourced from entitlements instead of client tiers.
--
-- ============================================================================
-- WHY THIS EXISTS
-- ============================================================================
-- On the Coaching tab, every coach showed $0.00 MRR and a blank ARPU. All ten
-- of them, at every window. It was not a data gap — it was arithmetic that
-- could only ever produce zero.
--
-- board_coaching_metrics decided who was paying inside `clients_priced`:
--
--     (cl.tier is not null and cl.tier <> 'free')
--       or cl.stripe_subscription_id is not null   as is_paying
--
-- and `client_rollup` then summed `monthly_price_cents` filtered on that flag.
-- Nothing writes either column. Measured against production:
--
--     status      tier    stripe_sub   count
--     active      free    false          567
--     waitlist    free    false          208
--     cancelled   free    false           64
--     ------------------------------------------
--     is_paying AND status='active' .......... 0
--
-- 839 rows, zero of them payable. So `sum(...) filter (where is_paying)` was
-- an empty sum, `coalesce(..., 0)` turned it into a hard 0, and the board
-- printed "$0" — indistinguishable from a coach who genuinely earns nothing.
-- This is exactly the failure 220 fixed for coaching churn ("0 reads as good
-- news"), in a different column, and it was never swept for.
--
-- Meanwhile the real money was sitting in coaching_entitlements the whole
-- time. 156 rows with access_active, joined to coaching_offers, summing to
-- $11,455/mo — which is the number board_monetization_metrics already reports
-- for the company. Per-coach and company-wide were reading different tables
-- and only one of them was populated.
--
-- ============================================================================
-- WHAT CHANGED
-- ============================================================================
-- One new CTE (`entitlement_mrr`) and a handful of lines rewired in
-- `per_coach_raw`. Everything else is byte-identical to 226, the definition
-- currently live in the database.
--
--   * per-coach `mrr_cents`      <- entitlements x offers, was client tiers
--   * per-coach `arpu_cents`     <- mrr / priced clients, was always null
--   * per-coach `priced_clients` / `unpriced_clients`  <- NEW, see below
--   * per-coach `asof_mrr_cents` <- reconstructed from granted_at/revoked_at,
--                                   stronger than the tier_changed_at
--                                   approximation it replaces
--   * company `coaching_mrr_cents` follows automatically and now agrees with
--     the Money tab instead of reporting 0
--
-- ============================================================================
-- WHY IT ALSO COUNTS WHAT IT CANNOT PRICE
-- ============================================================================
-- Fixing the source is not enough on its own, because the offer join misses
-- most of the time. In production only 17 of 156 active entitlements resolve
-- to an offer; the other 139 carry `offer_id = NULL`. Their price is unknown,
-- not zero.
--
-- Left as a bare figure this column would trade one confident wrong number
-- for another: Jacob would read "$100 MRR" across a roster of 96 clients. So
-- every coach row also carries `priced_clients` and `unpriced_clients`, and
-- the UI prints the shortfall underneath the money:
--
--     Jacob Oestreicher     $100      88 unpriced
--     Jesse Wilson        $1,000      18 unpriced
--     Prafull                 $0      17 unpriced
--
-- Stripe's own dashboard reports about $5,791/mo against roughly $1,455 here
-- once the test row is set aside, and that gap is these unpriced entitlements.
-- Around 79 of them do carry a `stripe_subscription_id`, so the real amounts
-- are recoverable from Stripe directly — the next piece of work, not
-- something this migration can invent.
--
-- `clients_priced` and `client_rollup` are deliberately left in place: they
-- still produce the client COUNTS (active / new / churned / retention), which
-- are correct and unrelated to pricing. Only the money columns move.
--
-- ============================================================================
-- WHAT THIS DOES NOT FIX
-- ============================================================================
-- Offer list price is not billed price. Coupons and per-subscription
-- discounts are invisible here, exactly as they are in the company-level
-- catalog figure this now matches; the live Stripe card on the Money tab
-- remains the only number that reflects what was actually charged.
--
-- Internal and test entitlements are still counted. At the time of writing a
-- single test offer priced at 1000000 cents ($10,000/mo) accounts for 87% of
-- the total. Nothing in the schema marks a coach, offer or entitlement as
-- internal, so excluding it is a schema decision, not something this
-- migration can infer. Filed separately.
--
-- ============================================================================
-- VERIFIED
-- ============================================================================
-- Postgres 18 harness, production schema, production rows for
-- coaching_coaches / coaching_offers / coaching_clients / coaching_entitlements.
-- Old (226) and new definitions run side by side on the same data:
--
--   coach              clients   BEFORE mrr   AFTER mrr   priced   unpriced
--   Ed Testing               1            0      1000000        1          0
--   Jesse Wilson            28            0       100000        9         18
--   AK Coaching              2            0        20000        3          1
--   Gabe Oreki               3            0        12500        1          7
--   Jacob Oestreicher       96            0        10000        1         88
--   Nuno                    88            0         3000        1          3
--   Prafull                 17            0            0        0         17
--   ryan helou               4            0            0        0          4
--   Ethan Coaching           1            0            0        0          1
--   syed                     0            0            0        0          0
--
--   company coaching_mrr_cents        0  ->  1145500
--   sum(per-coach)                          1145500
--   board_monetization catalog basis        1145500   <- now agree
--
-- Blast radius: of the 43 columns this function returns, 41 are byte-identical
-- to 226. The two that move are `coaching_mrr_cents` and `coach_table_json`,
-- and within the coach table only `mrr_cents` and `arpu_cents` change (plus
-- the two new counts). Client counts, churn, retention, GMV, payouts and
-- delivery-health scores are untouched.
--
-- Executes at p_days 7 / 30 / 90 / 365 / 9999, on an empty database and a
-- seeded one (plpgsql RETURN QUERY needs an exact tuple-descriptor match —
-- see 220's note; the column types here are unchanged).
--
-- Cross-checked against a completely independent code path: the per-coach
-- drill-down (app/services/board_coach_drilldown.py) already computed MRR
-- from entitlements x offers in Python, and its live production values match
-- this function coach for coach — 1000000 / 100000 / 10000 / 3000. The table
-- and the drill-down have been disagreeing until now; they no longer do.
--
-- ============================================================================
-- APPLY
-- ============================================================================
-- Standalone and idempotent. Supersedes 226's body for this one function; it
-- depends on nothing that 226 did not already depend on, and touches no other
-- RPC.
--
--   psql "$DATABASE_URL" -f apps/api/sql/235_board_coaching_mrr.sql
--
-- ============================================================================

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
  -- ---------------------------------------------------------------------
  -- Per-coach recurring revenue, taken from the table that actually records
  -- a purchase.
  --
  -- This used to come out of `client_rollup`, which decided who was paying
  -- with `coaching_clients.tier <> 'free' OR stripe_subscription_id IS NOT
  -- NULL` and priced them from the coach's tier config. No current checkout
  -- path writes either column: in production every row of coaching_clients
  -- is tier='free' with a null subscription id, so that predicate was false
  -- for every client of every coach. Per-coach MRR was therefore a hard 0
  -- for all of them, with ARPU null beside it — and a zero that can never
  -- become anything else reads as "this coach earns nothing" rather than
  -- "we are not measuring this". That is the same trap 220 already fixed
  -- once for coaching churn; this is the same fix for the money column.
  --
  -- coaching_entitlements is where a paid relationship is recorded, and it
  -- carries coach_id directly. Joined to coaching_offers it gives the offer
  -- price — deliberately the SAME basis board_monetization_metrics already
  -- uses for company-level coaching MRR, so the per-coach column now sums to
  -- the company figure instead of contradicting it.
  --
  -- Basis and its limits, stated rather than assumed:
  --   * Offer list price. Per-subscription discounts and coupons are NOT
  --     reflected — the live Stripe card on the Money tab is the one that
  --     includes those. Same caveat the company catalog-basis figure carries.
  --   * `offer_type = 'subscription'` only. One-off and installment offers
  --     are real revenue but not recurring, and they already show up in GMV.
  --   * Membership is `access_active`, matching the company query exactly.
  --     A client is counted once per coach even if they hold two entitlement
  --     rows with that coach, because ARPU divides by people, not contracts
  --     (the mistake 7.3 fixed for the company headcount).
  -- ---------------------------------------------------------------------
  entitlement_mrr as (
    select
      ce.coach_id,
      -- Split deliberately, because the join misses most of the time. Only
      -- 17 of 156 active entitlements in production resolve to an offer;
      -- the other 139 carry offer_id = NULL, so their price is unknown, not
      -- zero. Counting them separately is what stops this column reporting
      -- a confident low number: a coach with 89 clients and 1 priced offer
      -- is "$100 known, 88 unpriced", never "$100 MRR".
      count(distinct coalesce(ce.client_id::text, ce.profile_id::text, lower(ce.email)))
        filter (where ce.access_active and co.offer_type = 'subscription') as priced_clients,
      count(distinct coalesce(ce.client_id::text, ce.profile_id::text, lower(ce.email)))
        filter (where ce.access_active and ce.offer_id is null) as unpriced_clients,
      sum(
        case co.billing_interval
          when 'year' then co.amount_cents / 12.0
          else co.amount_cents::numeric
        end
      ) filter (where ce.access_active and co.offer_type = 'subscription')::numeric as mrr_cents,
      -- "As of the window start", for the prior-period delta. The client
      -- rollup could only approximate this from a single tier_changed_at;
      -- entitlements carry real grant/revoke timestamps, so this is the
      -- stronger reconstruction: granted before the window opened, and
      -- either still active or revoked after it opened.
      sum(
        case co.billing_interval
          when 'year' then co.amount_cents / 12.0
          else co.amount_cents::numeric
        end
      ) filter (
        where co.offer_type = 'subscription'
          and ce.granted_at < b.win_start
          and (
            ce.access_active
            or (ce.revoked_at is not null and ce.revoked_at >= b.win_start)
          )
      )::numeric as asof_mrr_cents
    from public.coaching_entitlements ce
    left join public.coaching_offers co on co.id = ce.offer_id
    cross join b
    group by ce.coach_id
  ),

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
      coalesce(em.priced_clients, 0) as active_paying_clients,
      coalesce(em.priced_clients, 0) as priced_clients,
      coalesce(em.unpriced_clients, 0) as unpriced_clients,
      coalesce(cr.new_clients_window, 0) as new_clients_window,
      coalesce(cr.churned_clients_window, 0) as churned_clients_window,
      cr.asof_active_clients,
      em.asof_mrr_cents,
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
      coalesce(em.mrr_cents, 0)::bigint as mrr_cents,
      coalesce(ta.gmv_cents, 0)::bigint as gmv_cents,
      round(coalesce(em.mrr_cents, 0)::numeric / nullif(coalesce(em.priced_clients, 0), 0), 0) as arpu_cents,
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
    left join entitlement_mrr em on em.coach_id = c.coach_id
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
          'priced_clients', priced_clients,
          'unpriced_clients', unpriced_clients,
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
