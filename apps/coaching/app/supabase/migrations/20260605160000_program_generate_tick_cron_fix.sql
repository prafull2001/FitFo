-- Fix the program_generate_tick cron job. The original command:
--
--   net.http_post(
--     url := current_setting('app.settings.supabase_url', true) || '/functions/...',
--     headers := jsonb_build_object('Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true)),
--     body := '{}'::jsonb
--   )
--
-- assumed two custom GUCs were set. They were never set in this project, so
-- current_setting returned NULL, the concatenated url and Authorization
-- header both came out NULL, and pg_net's http_request_queue rejected the
-- insert with a NOT NULL violation on every single tick since deploy. The
-- result: zero scheduled programs were ever generated. Both Ethan test
-- accounts hit this. Real paid clients would too.
--
-- Switch the cron to use private.call_edge('program-generate-tick'), which
-- hardcodes the project URL and uses X-Cron-Secret (which IS set). Every
-- other cron in this project already uses this exact pattern.
--
-- The program-generate-tick function was updated in the same commit to
-- accept X-Cron-Secret in addition to the existing Authorization: Bearer
-- service_role check, so direct invokes (smoke tests, manual ticks) keep
-- working.

-- Unschedule any older variant by name. Each call is wrapped in its own
-- exception block so the rest of the migration keeps moving if the job
-- doesn't exist (idempotent re-runs).
do $$
begin
  perform cron.unschedule('program_generate_tick_every_5min');
exception when others then null;
end $$;

do $$
begin
  perform cron.unschedule('jn-program-generate-tick');
exception when others then null;
end $$;

-- Re-schedule with the working pattern. We do NOT delete from cron.job
-- directly because the management role does not have DELETE privilege on
-- the cron schema; we rely on cron.unschedule + cron.schedule which run
-- as the postgres owner.
select cron.schedule(
  'jn-program-generate-tick',
  '*/5 * * * *',
  $$select private.call_edge('program-generate-tick');$$
);
