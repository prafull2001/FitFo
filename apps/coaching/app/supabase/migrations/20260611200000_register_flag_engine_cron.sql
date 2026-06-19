-- Register the weekly-flag-engine cron. The engine computes the 8 hard
-- review flags (rpe_drift, adherence, injury, plateau, quiz_quitting, ...)
-- into weekly_review_flags every Sunday night. It was built and parked;
-- me-cohort + WeeklyReviewQueue now consume the table, so it runs for real.
-- Sundays 02:30 UTC: after macro-engine-run (01:30) and program-update (01:00)
-- so flags see the freshest weekly state.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'jn-weekly-flag-engine') then
    perform cron.unschedule('jn-weekly-flag-engine');
  end if;
end $$;

select cron.schedule(
  'jn-weekly-flag-engine',
  '30 2 * * 0',
  $$select private.call_edge('weekly-flag-engine');$$
);
