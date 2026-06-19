-- Register maintenance-sweep on a daily cron (P0-3 + P0-4 self-heal).
--   1. Reverts lapsed tier grants (tier_grant_expires_at < now) to free.
--   2. Heals stranded paid clients (no current client_cycle) by creating a
--      current cycle carrying their active program forward, so nobody is left on
--      "Rest day" if the weekly cron ever misses a run.
-- Idempotent; safe to re-run. Requires pg_cron + private.call_edge (CRON_SECRET).

select cron.unschedule(jobid) from cron.job where jobname = 'jn-maintenance-sweep';

-- Daily at 03:30 UTC (after the Sunday/Monday program + adherence crons).
select cron.schedule('jn-maintenance-sweep', '30 3 * * *', $$select private.call_edge('maintenance-sweep');$$);
