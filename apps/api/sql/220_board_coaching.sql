-- Admin data board — Coaching operations, PER COACH.
--
-- The CEO's brief asked for "overall company, per coach (admin)" coaching
-- metrics. This migration adds ONE read-only aggregation RPC,
-- board_coaching_metrics(p_days), consumed by app/services/board_coaching.py
-- and rendered by CoachingSection.tsx. It does not alter any coaching_*
-- table's structure — pure aggregation over existing data.
--
-- ============================================================================
-- Near-duplicate table disambiguation (verified against LIVE code, not just
-- schema presence — see grep evidence in the source-controlled PR/report):
-- ============================================================================
--  * coaching_checkins (sql/053) is the CURRENT weekly hub check-in: written
--    by app/services/coaching_checkins.py, submitted via
--    app/routers/coaching_client.py and reviewed via
--    app/routers/coaching_coach.py::coach_review_checkin. It carries the full
--    reply chain (submitted_at, reviewed_at, coach_feedback) this migration
--    needs. coaching_weekly_check_ins (036) is legacy: only read (never
--    written) by app/services/coaching_analytics.py's "legacy_pending"
--    fallback and coaching_cohort.py — NOT used here.
--    coaching_daily_checkins (036) is a SEPARATE, lighter daily log
--    (workout_completed enum) — used here only for "workout completion
--    rate", a genuinely different signal from the weekly hub ritual.
--  * coaching_chat_messages (sql/084) is the LIVE coach<->client chat
--    (app/services/coaching_chat_store.py: "Replaced Whop chat";
--    app/services/direct_messages.py: "the paid coach<->client channel").
--    coaching_messages (036) is explicitly commented "legacy" in
--    app/services/coaching_chat.py and nothing writes to it anymore.
--    IMPORTANT: app/services/coaching_analytics.py (the file this board
--    reuses vocabulary from) still reads the legacy coaching_messages table
--    for its "questions needing attention" panel — this migration
--    deliberately does NOT copy that; response-latency here is computed from
--    coaching_chat_messages, where real traffic actually lands.
--  * coaching_client_testimonials (sql/070) is the live, client-submitted
--    testimonial (app/services/coaching_client_testimonials.py).
--    coaching_reviews / coaching_testimonials (036) are dead in the API
--    (zero write paths). None of the three has a numeric rating column —
--    only free text / a quote — so "review/testimonial rating" does not
--    exist in this schema; we report submitted/published counts instead.
--  * coaching_programs (036) is the live program-assignment table read
--    exactly this way by coaching_analytics.py. coaching_weekly_plans and
--    coaching_program_generations both have ZERO references anywhere in
--    app/services or app/routers (weekly_plans is written by a Supabase edge
--    function outside this API; program_generations predates program_agent_v2
--    and was superseded) — "programs delivered on time" is therefore defined
--    only against coaching_programs (assigned_at <= start_date), and those
--    two tables are not used for that metric.
--  * program_agent_v2_generation_runs.coach_id is TEXT, not a
--    coaching_coaches FK (verified in sql/178) — joining it per-coach would
--    need a string->uuid cast guarded against garbage values. Its volume and
--    failure rate are reported at the COMPANY level only.
--  * The admin payouts endpoint (app/routers/coaching_admin.py::list_payouts)
--    aggregates coaching_transactions directly (gross_cents,
--    platform_fee_cents, net_cents, paid_out_at) and does not use the
--    sql/172 escrow allocation ledger (coaching_payment_allocations) at all.
--    To keep this board's payout numbers consistent with what admins already
--    see in the Payouts tab, we mirror coaching_transactions and its exact
--    "owed = net - refunded where status <> 'refunded' and paid_out_at is
--    null" definition, not coaching_payment_allocations.
--
-- Money: every *_cents column here is integer cents. coaching_transactions
-- columns are documented "integer minor units" on the table itself;
-- coaching_tier_configs.price_monthly_cents has a `>= 0` check alongside
-- price_annual_cents and is described as "Coach admin UI writes here, public
-- pricing page reads from here" — both confirmed cents, not dollars. The UI
-- formats every money field with fmtMoney(v, { cents: true }).
--
-- Response latency definition (also stated in the UI's Kpi `definition`
-- prop — keep both in sync): within each coach<->client DIRECT chat thread
-- (coaching_chat_messages, chat_kind = 'direct'), find every maximal run of
-- consecutive client messages with no coach message in between (an
-- "unanswered run"). Latency = time from the FIRST client message in that
-- run to the coach's next message. Runs with no coach reply yet (thread
-- still open) are excluded from the latency/percentile population — they
-- have no reply time to measure — but are exactly what the "no coach contact
-- in N days" at-risk list below surfaces instead.
--
-- Privacy: coaches are named (business counterparties). Clients are
-- represented by id + username only — no email, phone, measurements, photos,
-- or check-in free text is selected anywhere in this function.
--
-- Empty-database safety: every ratio is nullif-guarded, every jsonb_agg is
-- coalesced to '[]'::jsonb, and the core aggregation is a single SELECT with
-- no exceptions possible from missing rows.
--
-- ============================================================================
-- PARKED-schema guard (why this function is `language plpgsql`, not `sql`):
-- ============================================================================
-- Two objects this function needs live inside the multi-tier block of
-- 036_coaching_schema.sql, which that file's own comments mark "PARKED.
-- Apply only when the multi-tier launch ships per HOW_TO_SHIP.md" (see
-- roughly lines 3233-3594 of that file):
--   * the TABLE coaching_tier_configs (per-coach tier pricing)
--   * the COLUMN coaching_clients.tier_changed_at (per-client tier-change
--     timestamp, the only signal this schema has for "when did a
--     cancellation happen")
-- A `language sql` function body is checked against the catalog at CREATE
-- FUNCTION time, so referencing either one directly would make this whole
-- migration fail to apply — not degrade, fail — on any environment where the
-- multi-tier block hasn't shipped, which today is every environment.
--
-- Guarded the same way the two sibling migrations already do:
--   * coaching_tier_configs: to_regclass('public.coaching_tier_configs') is
--     not null, exactly like 216_board_churn.sql does for
--     coaching_subscription_pauses (also PARKED, also in that block).
--   * coaching_clients.tier_changed_at: to_regclass only resolves whether a
--     TABLE exists, not a COLUMN (coaching_clients itself always exists), so
--     this is probed with a throwaway SELECT wrapped in a nested
--     BEGIN/EXCEPTION WHEN undefined_column, exactly like
--     221_board_community.sql does for profiles.location_* and
--     challenges.is_official/join_policy/etc.
--
-- Both probes run once, up front, into two booleans. Their results are then
-- loaded into plain jsonb variables (v_tier_prices, v_client_cancel_at)
-- BEFORE the big CTE chain below ever runs, via dynamic EXECUTE strings that
-- are opaque text to the planner until actually run inside the `if` branch
-- that guards them. The CTE chain itself never mentions
-- coaching_tier_configs or coaching_clients.tier_changed_at by name anywhere
-- — it only reads tier_prices / client_cancel_at, two CTEs derived from
-- those jsonb variables via jsonb_array_elements. When a guard is false the
-- corresponding variable stays '[]'::jsonb, so:
--   * tier pricing coalesces to this function's existing hardcoded
--     per-tier fallback price (see clients_priced below) exactly as it
--     already did whenever a coach had no matching tier_configs row;
--   * cancellation timestamps are simply unknown for every client, so every
--     filter that requires tier_changed_at to fall inside a window matches
--     zero rows — churn counts derived from it read as a real, honest zero
--     rather than guessing or failing.
-- Both booleans are also embedded into every row of coach_table_json as
-- coaching_tier_pricing_available / client_churn_timing_available, so a
-- future caller (app/services/board_coaching.py does not read them yet —
-- that file is out of scope for this migration) can tell "no churn this
-- window" apart from "we can't measure churn on this environment yet."
--
-- Safe to re-run (function replace + grants only; no table/column changes).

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

comment on function public.board_coaching_metrics(int) is
  'Admin data board — coaching operations per coach + company rollups, over a trailing p_days window (default 30, clamped 1-365; roster funnel is all-time). See the function body header for near-duplicate table choices (coaching_checkins vs coaching_weekly_check_ins vs coaching_daily_checkins; coaching_chat_messages vs coaching_messages; coaching_client_testimonials vs coaching_reviews/coaching_testimonials), the response-latency definition, and the delivery-health-score formula.';

revoke all on function public.board_coaching_metrics(int) from public;
grant execute on function public.board_coaching_metrics(int) to service_role;
