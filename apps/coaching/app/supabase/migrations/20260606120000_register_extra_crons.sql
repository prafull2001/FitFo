-- ---------------------------------------------------------------------------
-- Register additional pg_cron jobs that R7 found unscheduled.
--
-- Adds three production-critical schedules on top of the original set in
-- CRON_SETUP.md. All three edge functions exist under
-- app/supabase/functions/ (macro-engine-run, notify-daily, adherence-eval).
--
-- This migration assumes the original setup has already run, i.e.:
--   * pg_cron and pg_net extensions are enabled
--   * schema 'private' exists
--   * function private.call_edge(text) already exists and carries the
--     CRON_SECRET header
--
-- All times UTC. We accept the standard 1 hour DST drift for PT-anchored
-- schedules (matches the convention used by the original cron block).
-- ---------------------------------------------------------------------------

-- Idempotent: drop prior jobs with these names before re-creating.
select cron.unschedule(jobid) from cron.job where jobname in (
  'jn-macro-engine-run',
  'jn-notify-daily',
  'jn-adherence-eval'
);

-- Sundays 01:30 UTC, weekly macro recompute.
select cron.schedule(
  'jn-macro-engine-run',
  '30 1 * * 0',
  $$select private.call_edge('macro-engine-run');$$
);

-- Daily client notifications. Two fires per day so clients on either coast
-- get a same-day touch: 14:00 UTC (7am PT) and 03:00 UTC (8pm PT prev day).
-- pg_cron handles comma lists in a single expression cleanly.
select cron.schedule(
  'jn-notify-daily',
  '0 3,14 * * *',
  $$select private.call_edge('notify-daily');$$
);

-- Mondays 02:00 UTC, weekly adherence rollup that feeds the dashboards.
select cron.schedule(
  'jn-adherence-eval',
  '0 2 * * 1',
  $$select private.call_edge('adherence-eval');$$
);
