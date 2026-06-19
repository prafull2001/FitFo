-- 2026-06-06 R8 fix: register the 7 core production cron jobs.
--
-- R8 panel found that CRON_SETUP.md still required a manual one-time SQL paste
-- to register the core 7 cron jobs (automation-runner, cron-trigger-evaluator,
-- no-show-recovery, book-reminder, qualifier-followup, program-update-weekly,
-- nutrition-update-weekly). With the R7 trio (macro-engine-run, notify-daily,
-- adherence-eval) those 7 are the only ones that still live outside migrations.
-- Move them in so the production cron set is fully reproducible.
--
-- Assumptions (same as 20260606120000_register_extra_crons.sql):
-- - pg_cron and pg_net extensions are enabled.
-- - private.call_edge(text) helper exists with the CRON_SECRET baked in
--   (from the original CRON_SETUP.md paste).
--
-- Idempotent: each cron job is unscheduled by jobname first, then rescheduled.

select cron.unschedule(jobid) from cron.job where jobname in (
  'jn-automation-runner',
  'jn-cron-trigger-eval',
  'jn-no-show-recovery',
  'jn-book-reminder',
  'jn-qualifier-followup',
  'jn-program-update',
  'jn-nutrition-update'
);

-- automation-runner: every minute. Processes due drip steps (lead nurture,
-- onboarding, missed-day-poke fan-out, etc.).
select cron.schedule('jn-automation-runner',  '* * * * *',   $$select private.call_edge('automation-runner');$$);

-- cron-trigger-evaluator: every 5 minutes. Matches cron-triggered automations
-- (missed-day-poke, sunday-recap, hydration-nudge) against the current tick
-- and enqueues runs. Audience resolution is now slug-aware (R8 fix).
select cron.schedule('jn-cron-trigger-eval',  '*/5 * * * *', $$select private.call_edge('cron-trigger-evaluator');$$);

-- no-show-recovery: every 5 minutes. Fires SMS + email + push immediately
-- after a missed booking with a re-book link.
select cron.schedule('jn-no-show-recovery',   '*/5 * * * *', $$select private.call_edge('no-show-recovery');$$);

-- book-reminder: hourly at :00. Sends 24h + 1h booking reminders.
select cron.schedule('jn-book-reminder',      '0 * * * *',   $$select private.call_edge('book-reminder');$$);

-- qualifier-followup: hourly at :30. Detects abandoned qualifiers + qualified-
-- no-book leads and enqueues nudge runs.
select cron.schedule('jn-qualifier-followup', '30 * * * *',  $$select private.call_edge('qualifier-followup');$$);

-- program-update-weekly: Sundays 01:00 UTC. Adapts next week's programs from
-- this week's data. Now auto-applies (R7 flip) so clients see the new program
-- Monday morning without coach approval.
select cron.schedule('jn-program-update',     '0 1 * * 0',   $$select private.call_edge('program-update-weekly');$$);

-- nutrition-update-weekly: Sundays 01:15 UTC. Same for nutrition.
select cron.schedule('jn-nutrition-update',   '15 1 * * 0',  $$select private.call_edge('nutrition-update-weekly');$$);
