-- Creator Brain Data tab: durable scrape cursor + URL history + daily cap.
-- Replaces ephemeral apps/api/data/*.json files that vanish on redeploy /
-- multi-instance hosts (which left the UI at "No URLs yet" / phantom 100/100).

alter table public.coaching_creator_brain
  add column if not exists data_scrape jsonb not null default '{}'::jsonb;

comment on column public.coaching_creator_brain.data_scrape is
  'Per-coach TikTok scrape pipeline state: urls, cursor, daily cap, autopilot.';

create index if not exists coaching_creator_brain_data_scrape_cron_idx
  on public.coaching_creator_brain ((data_scrape->'autopilot'->>'enabled'))
  where (data_scrape->'autopilot'->>'enabled') = 'true';
