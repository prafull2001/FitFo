-- Reliability & developer punchlist for the admin data board.
--
-- This is the section an on-call/on-duty developer opens when something is
-- broken, so it is built to degrade gracefully more aggressively than any
-- other board section:
--
--   * The migration-drift block (which SQL files in apps/api/sql/ are not
--     yet applied to this database) is DELIBERATELY NOT computed in this
--     function. If it were, an unapplied migration 222 could never report
--     itself as unapplied — the RPC that would answer the question wouldn't
--     exist yet. Instead app/services/board_reliability.py answers that
--     question itself, by probing table/function existence directly via the
--     Supabase client (the same missing-table detection idiom
--     schema_migrations.is_missing_table_error already uses), which works
--     whether or not this migration has landed.
--   * Crash-free-user-rate uses total registered `profiles` as its active-
--     user denominator, not `user_daily_activity` (212). 212 is itself one
--     of the migrations this board reports as commonly unapplied, and a
--     plain-SQL function body is bound to the catalog at CREATE FUNCTION
--     time — referencing a table that may not exist yet would make this
--     entire migration fail to install, taking every other block on this
--     card down with it. Using `profiles` trades precision (it is "% of all
--     registered users who did not error", not "% of active users") for a
--     denominator that always exists. Noted in the Kpi definition, not
--     hidden.
--   * Every list column is capped in SQL (top 25-40 rows) with the true
--     total returned alongside it, matching 212/213's convention.
--   * Verified against the live table definitions before writing a single
--     column reference: 139_app_error_reports.sql (+146 for user_email/
--     user_name), 150_system_health_metrics.sql, 017_subscription_state.sql
--     (notification_log), 167_coaching_stream_funnel.sql
--     (notification_open_events), 016_user_push_tokens.sql,
--     005_workout_persistence.sql (ingestion_jobs),
--     056_automated_coaching_plans.sql (coaching_plan_jobs),
--     148_coaching_client_migrations.sql (coaching_migration_jobs),
--     036_coaching_schema.sql (coaching_automation_runs,
--     coaching_stripe_events), 178_program_agent_v2_lifecycle.sql
--     (program_agent_v2_generation_runs), 067_creator_data_pipeline.sql
--     (content_processing_jobs).
--   * system_health_hourly (150) has exactly four columns: hour_start,
--     api_requests, api_server_errors, successful_logins. There is no
--     latency column and no per-endpoint/path breakdown anywhere in the
--     schema, so "p95 latency" and "worst endpoints" from the brief are NOT
--     computed here — they are impossible with the current schema. Both are
--     reported as data-quality gaps by the Python layer instead of being
--     faked. "Uptime" is likewise approximated as the share of hours in the
--     window with a server-error rate <= 1% (or no traffic at all, which
--     reads as healthy rather than as unknown) — a real synthetic uptime
--     check does not exist in this codebase.
--   * Push "delivered" means Expo accepted the push for delivery (at least
--     one per-token ticket in notification_log.expo_response->'data' has
--     status = 'ok'), NOT a confirmed on-device delivery receipt — this
--     codebase never calls Expo's separate push-receipts API, so true
--     delivery confirmation is a data-quality gap, not a number this
--     function can produce. "Scheduled" is every notification_log row in
--     the window (including ones skipped for having no push token) because
--     there is no separate persisted queue of not-yet-attempted sends;
--     notification_log is the closest thing to one.
--   * Webhook health only covers coaching_stripe_events (036/045), because
--     it is the only inbound-webhook table in the codebase that persists
--     anything at all — and even it only records an event AFTER
--     coaching_webhook_handlers.handle_stripe_event finishes processing
--     without raising, so a processing failure leaves zero row (Stripe will
--     retry and it may still land on a later attempt). Resend, Sendblue,
--     Telnyx (aside from sms_inbound_messages, a different concern), Whop,
--     and RevenueCat webhook routers do not persist a received/failed
--     ledger at all. So this function reports `coaching_stripe_events`
--     volume as "processed" (not "received"), and the Python layer records
--     the total absence of failure/backlog tracking for every provider as a
--     data-quality gap rather than reporting a fabricated zero.
--   * Job "runs" for every queue are anchored on the row's creation moment —
--     `created_at` for five of the six queues; `program_agent_v2_generation_
--     runs` has no `created_at` column at all, so `started_at` (not null,
--     defaults to now()) stands in for it. "Ran in this window" means "was
--     created/started in this window", regardless of when it finished.
--     "Oldest stuck" job per queue deliberately ignores the window (a job
--     stuck since before the window is the single most important number on
--     this card) and is a raw age in hours off that same anchor timestamp.
--
-- Safe to re-run.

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

comment on function public.board_reliability_metrics(int) is
  'Reliability & developer-punchlist metrics for the admin data board: client error volume/users-affected/crash-free rate + daily series + top signatures ranked by users affected + breakdown by app version (app_error_reports); API request volume/server-error rate/approximate uptime + daily series (system_health_hourly — no latency or per-endpoint columns exist, so p95 latency and worst-endpoints are NOT computed here); push notification funnel scheduled/sent/delivered(Expo-accepted)/opened + push-token coverage (notification_log, notification_open_events, user_push_tokens, profiles); background job health across 6 queues with failure rate, median duration, and oldest stuck job; and coaching_stripe_events volume as the only measurable webhook signal in the codebase. Every prior_* field is the same computation over the immediately preceding window of equal length. Migration-drift detection is intentionally NOT part of this function — see the header comment for why that lives in board_reliability.py instead. Never throws on an empty database.';

revoke all on function public.board_reliability_metrics(int) from public;
grant execute on function public.board_reliability_metrics(int) to service_role;
