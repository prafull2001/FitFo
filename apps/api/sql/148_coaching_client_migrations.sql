-- Spreadsheet-to-FitFo client migration (P0: client roster import).
-- A coach uploads a CSV/XLSX roster, confirms column mappings, previews
-- validation results, imports rows as unclaimed coaching_clients ("ghost"
-- rows with null profile_id), and sends claim-code invites that clients
-- redeem through the existing in-app claim flow.

create extension if not exists pgcrypto;

create table if not exists public.coaching_migration_jobs (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaching_coaches(id) on delete cascade,
  status text not null default 'awaiting_mapping'
    check (status in ('awaiting_mapping', 'ready_to_import', 'importing', 'completed', 'failed')),
  source_type text not null default 'csv',
  original_filename text,
  checksum text,
  sheet_name text,
  headers jsonb not null default '[]'::jsonb,
  -- { "<source column>": "<fitfo field>" } confirmed by the coach.
  mappings jsonb not null default '{}'::jsonb,
  -- Proposed mappings + confidence from alias/AI matching, for the wizard UI.
  proposed_mappings jsonb not null default '[]'::jsonb,
  total_rows integer not null default 0,
  ready_rows integer not null default 0,
  warning_rows integer not null default 0,
  error_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  imported_rows integer not null default 0,
  invited_rows integer not null default 0,
  error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists coaching_migration_jobs_coach_created_idx
  on public.coaching_migration_jobs (coach_id, created_at desc);

create table if not exists public.coaching_migration_rows (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.coaching_migration_jobs(id) on delete cascade,
  row_number integer not null,
  raw jsonb not null default '{}'::jsonb,
  normalized jsonb not null default '{}'::jsonb,
  validation_status text not null default 'ready'
    check (validation_status in ('ready', 'warning', 'error', 'duplicate', 'imported', 'skipped')),
  issues jsonb not null default '[]'::jsonb,
  -- Existing roster row this record collides with (duplicate detection).
  duplicate_client_id uuid,
  -- Set once the row has been imported (idempotent commit / retry).
  client_id uuid,
  invite_code text,
  invited_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists coaching_migration_rows_job_idx
  on public.coaching_migration_rows (job_id, row_number);

alter table public.coaching_migration_jobs enable row level security;
alter table public.coaching_migration_rows enable row level security;

comment on table public.coaching_migration_jobs is
  'Coach spreadsheet import sessions (roster migration wizard).';
comment on table public.coaching_migration_rows is
  'Per-row parse/validation/import state for a coaching migration job.';
