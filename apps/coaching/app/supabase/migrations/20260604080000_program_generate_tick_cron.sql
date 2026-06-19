-- pg_cron schedule for program-generate-tick.
--
-- Runs every 5 minutes, looks up clients whose 3-hour intake delay has
-- elapsed, and kicks the program-generate edge function for each. The tick
-- function itself is service-role only and idempotent (it filters by
-- program_generation_state='scheduled' and flips the state before kicking
-- the generation, so a re-entry from a second cron run won't double-fire).
--
-- pg_cron + pg_net are Supabase-managed extensions. Both 'create extension'
-- calls are no-ops if already present.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Drop any prior version of the same-named job before recreating, so this
-- migration is re-runnable in environments where the job already exists.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'program_generate_tick_every_5min') then
    perform cron.unschedule('program_generate_tick_every_5min');
  end if;
end $$;

-- Schedule: every 5 minutes, POST to /functions/v1/program-generate-tick.
-- The service-role key is read out of a Supabase project-level secret
-- (set via `supabase secrets set SUPABASE_SERVICE_ROLE_KEY=...`). The
-- function URL is built from the SUPABASE_URL secret the same way other
-- pg_cron jobs do in this codebase.
select cron.schedule(
  'program_generate_tick_every_5min',
  '*/5 * * * *',
  $$
    select
      net.http_post(
        url := current_setting('app.settings.supabase_url', true) || '/functions/v1/program-generate-tick',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true)
        ),
        body := '{}'::jsonb
      );
  $$
);

comment on extension pg_cron is 'Fix A: scheduling for program-generate-tick (every 5 minutes).';
