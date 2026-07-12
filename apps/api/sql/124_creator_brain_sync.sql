-- Creator Brain: continuous background sync (incremental TikTok ingestion).
-- One-time enable per coach; the API scheduler appends new posts over time.

alter table public.coaching_creator_brain
  add column if not exists sync_enabled boolean not null default false,
  add column if not exists ingestion_state jsonb not null default '{}'::jsonb,
  add column if not exists last_synced_at timestamptz;

comment on column public.coaching_creator_brain.sync_enabled is
  'When true, the in-process scheduler periodically ingests new TikTok content for this coach.';
comment on column public.coaching_creator_brain.ingestion_state is
  'Tracks ingested video ids and cumulative ingestion counters.';
comment on column public.coaching_creator_brain.last_synced_at is
  'Timestamp of the last successful (or no-op) background sync.';
