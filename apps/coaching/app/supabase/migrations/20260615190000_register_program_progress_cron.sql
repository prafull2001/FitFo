-- Register the weekly program-progress cron. Computes per-exercise progressive
-- overload + repeated-swap suggestions into program_change_suggestions for coach
-- approval. Sundays 03:00 UTC, after the flag engine (02:30) so the week's logs
-- are settled.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'jn-program-progress') then
    perform cron.unschedule('jn-program-progress');
  end if;
end $$;

select cron.schedule(
  'jn-program-progress',
  '0 3 * * 0',
  $$select private.call_edge('program-progress');$$
);
