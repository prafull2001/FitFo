-- R4 panel security fixes (applied to prod via Management API 2026-06-12):
-- 1. client_events: referenced by fake-checkout, flag engine, and audit
--    writes since the R30 era but the table never existed in prod, so
--    every insert silently failed. Created with RLS on (service role only).
-- 2. RLS enabled on weekly_review_flags + flag_engine_runs: client pain
--    and quitting language must not be readable with the public anon key.

create table if not exists client_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id) on delete cascade,
  kind text not null,
  payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_client_events_client on client_events(client_id, created_at desc);
alter table client_events enable row level security;
alter table weekly_review_flags enable row level security;
alter table flag_engine_runs enable row level security;
