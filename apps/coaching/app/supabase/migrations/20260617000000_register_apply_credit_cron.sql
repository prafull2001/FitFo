-- P0 fix: register apply-credit on a daily cron.
--
-- adherence-eval ISSUES free-month credits (credits.upsert credit_type='free_month')
-- when a client hits their adherence target, but NOTHING was applying them to
-- Stripe. apply-credit is the only thing that turns a credit into a 100%-off
-- coupon on the next invoice, and it was never cronned or chain-called, so every
-- client who earned a free month still got charged in full.
--
-- apply-credit is idempotent (it only touches credits where applied_at IS NULL,
-- and stamps applied_at after applying), so a daily run is safe and will catch
-- any unapplied credit before its cycle's invoice.
--
-- Assumes pg_cron + the private.call_edge(text) helper (carries CRON_SECRET).
-- Idempotent: unschedule by name first, then reschedule.

select cron.unschedule(jobid) from cron.job where jobname = 'jn-apply-credit';

-- Daily at 04:00 UTC.
select cron.schedule('jn-apply-credit', '0 4 * * *', $$select private.call_edge('apply-credit');$$);
