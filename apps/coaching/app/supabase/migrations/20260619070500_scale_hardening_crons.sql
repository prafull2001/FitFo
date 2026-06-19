-- 500-user hardening, cron layer (from the prod-readiness audit).

-- P1: cleanup_rate_limits was defined but never scheduled -> rate_limits grows
-- unbounded and slowly poisons every public endpoint's rate-limit RPC. Register
-- it nightly. SECURITY DEFINER, index-supported delete; 05:00 UTC avoids sweeps.
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'jn-cleanup-rate-limits';
exception when others then null; end $$;
select cron.schedule('jn-cleanup-rate-limits', '0 5 * * *', $$select cleanup_rate_limits(7);$$);

-- P1: notify-daily fires only at 03:00 + 14:00 UTC, but inWindow() assumes a
-- 30-min cron granularity (hour==target && minute<30). So only US-Pacific clients
-- ever land in the window; every other timezone gets zero check-in nudges. Run
-- every 30 min so each client's local 7am/8pm is hit (no dup: :00 passes, :30 fails).
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'jn-notify-daily';
exception when others then null; end $$;
select cron.schedule('jn-notify-daily', '*/30 * * * *', $$select private.call_edge('notify-daily');$$);
