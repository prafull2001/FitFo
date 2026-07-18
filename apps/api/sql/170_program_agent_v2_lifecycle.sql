-- Program Agent V2 Step 12 — versioned locked-week lifecycle persistence.
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.program_agent_v2_programs (
  id uuid primary key default gen_random_uuid(),
  client_id text not null,
  coach_id text not null,
  coaching_relationship_id text not null,
  lifecycle_status text not null check (lifecycle_status in ('draft', 'active', 'completed', 'archived')),
  current_active_week_number integer check (current_active_week_number is null or current_active_week_number >= 1),
  latest_staged_week_number integer not null check (latest_staged_week_number >= 1),
  initial_context_json jsonb not null,
  initial_context_fingerprint char(64) not null check (initial_context_fingerprint ~ '^[0-9a-f]{64}$'),
  lock_version integer not null default 1 check (lock_version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  archived_at timestamptz
);

create unique index if not exists program_agent_v2_programs_active_relationship_key
  on public.program_agent_v2_programs (coaching_relationship_id)
  where archived_at is null and lifecycle_status <> 'archived';

create table if not exists public.program_agent_v2_week_revisions (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.program_agent_v2_programs(id) on delete cascade,
  week_number integer not null check (week_number >= 1),
  revision_number integer not null check (revision_number >= 1),
  lifecycle_status text not null check (
    lifecycle_status in (
      'pending_approval',
      'approved_locked',
      'active',
      'completed',
      'rejected',
      'superseded'
    )
  ),
  origin text not null check (origin in ('initial_generation', 'weekly_adaptation')),
  artifact_schema_version text not null,
  artifact_json jsonb not null,
  artifact_fingerprint char(64) not null check (artifact_fingerprint ~ '^[0-9a-f]{64}$'),
  source_week_revision_id uuid references public.program_agent_v2_week_revisions(id),
  source_program_fingerprint char(64) not null check (source_program_fingerprint ~ '^[0-9a-f]{64}$'),
  source_compiled_results_fingerprint char(64) check (
    source_compiled_results_fingerprint is null
    or source_compiled_results_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  adaptation_prompt_version text,
  requires_coach_review boolean not null default false,
  review_reasons_json jsonb not null default '[]'::jsonb,
  is_current_revision boolean not null default true,
  approved_by text,
  approved_at timestamptz,
  rejected_by text,
  rejected_at timestamptz,
  rejection_reason text,
  activated_at timestamptz,
  completed_at timestamptz,
  superseded_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (program_id, week_number, revision_number),
  check (
    (origin = 'initial_generation' and week_number = 1 and source_week_revision_id is null)
    or (origin = 'weekly_adaptation' and week_number = 2 and source_week_revision_id is not null)
  )
);

create unique index if not exists program_agent_v2_week_revisions_current_key
  on public.program_agent_v2_week_revisions (program_id, week_number)
  where is_current_revision = true;

create unique index if not exists program_agent_v2_week_revisions_active_key
  on public.program_agent_v2_week_revisions (program_id)
  where lifecycle_status = 'active';

create or replace function public.program_agent_v2_week_revisions_immutable()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    if new.artifact_json is distinct from old.artifact_json
      or new.artifact_fingerprint is distinct from old.artifact_fingerprint
      or new.source_program_fingerprint is distinct from old.source_program_fingerprint
      or new.source_compiled_results_fingerprint is distinct from old.source_compiled_results_fingerprint
      or new.origin is distinct from old.origin
      or new.week_number is distinct from old.week_number
      or new.revision_number is distinct from old.revision_number
      or new.program_id is distinct from old.program_id
      or new.created_by is distinct from old.created_by
      or new.created_at is distinct from old.created_at
      or new.adaptation_prompt_version is distinct from old.adaptation_prompt_version
      or new.artifact_schema_version is distinct from old.artifact_schema_version
      or new.source_week_revision_id is distinct from old.source_week_revision_id
    then
      raise exception 'program_agent_v2 week revision artifact fields are immutable';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists program_agent_v2_week_revisions_immutable_trg
  on public.program_agent_v2_week_revisions;

create trigger program_agent_v2_week_revisions_immutable_trg
  before update on public.program_agent_v2_week_revisions
  for each row execute function public.program_agent_v2_week_revisions_immutable();

create table if not exists public.program_agent_v2_generation_runs (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.program_agent_v2_programs(id) on delete cascade,
  source_week_revision_id uuid not null references public.program_agent_v2_week_revisions(id),
  target_week_number integer not null check (target_week_number >= 2),
  source_program_fingerprint char(64) not null check (source_program_fingerprint ~ '^[0-9a-f]{64}$'),
  source_compiled_results_fingerprint char(64) not null check (
    source_compiled_results_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  idempotency_key text not null,
  status text not null check (status in ('started', 'completed', 'failed', 'superseded')),
  started_by text not null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  failed_at timestamptz,
  safe_error_code text,
  staged_week_revision_id uuid references public.program_agent_v2_week_revisions(id),
  unique (program_id, source_week_revision_id, source_program_fingerprint, source_compiled_results_fingerprint, idempotency_key),
  unique (program_id, source_week_revision_id, idempotency_key),
  check (
    (status = 'completed' and staged_week_revision_id is not null)
    or status <> 'completed'
  )
);

create or replace function public.program_agent_v2_generation_runs_target_week_check()
returns trigger
language plpgsql
as $$
declare
  source_week integer;
begin
  select week_number into source_week
  from public.program_agent_v2_week_revisions
  where id = new.source_week_revision_id;
  if source_week is null then
    raise exception 'source week revision not found';
  end if;
  if new.target_week_number <> source_week + 1 then
    raise exception 'target_week_number must be source week + 1';
  end if;
  return new;
end;
$$;

drop trigger if exists program_agent_v2_generation_runs_target_week_trg
  on public.program_agent_v2_generation_runs;

create trigger program_agent_v2_generation_runs_target_week_trg
  before insert or update on public.program_agent_v2_generation_runs
  for each row execute function public.program_agent_v2_generation_runs_target_week_check();

create table if not exists public.program_agent_v2_lifecycle_events (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.program_agent_v2_programs(id) on delete cascade,
  week_revision_id uuid references public.program_agent_v2_week_revisions(id),
  generation_run_id uuid references public.program_agent_v2_generation_runs(id),
  event_type text not null,
  actor_id text not null,
  actor_type text not null check (actor_type in ('coach', 'client', 'system')),
  idempotency_key text,
  previous_status text,
  new_status text,
  safe_details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists program_agent_v2_lifecycle_events_program_created_idx
  on public.program_agent_v2_lifecycle_events (program_id, created_at desc);

create table if not exists public.program_agent_v2_idempotency (
  actor_id text not null,
  program_id text not null,
  operation text not null,
  idempotency_key text not null,
  request_fingerprint text not null,
  result_ref text not null,
  created_at timestamptz not null default now(),
  unique (actor_id, program_id, operation, idempotency_key)
);

create index if not exists program_agent_v2_idempotency_program_idx
  on public.program_agent_v2_idempotency (program_id, created_at desc);

alter table public.program_agent_v2_programs enable row level security;
alter table public.program_agent_v2_week_revisions enable row level security;
alter table public.program_agent_v2_generation_runs enable row level security;
alter table public.program_agent_v2_lifecycle_events enable row level security;
alter table public.program_agent_v2_idempotency enable row level security;

comment on table public.program_agent_v2_programs is
  'Program Agent V2 lifecycle root record with optimistic lock_version.';

-- rollback:
-- drop table if exists public.program_agent_v2_idempotency cascade;
-- drop table if exists public.program_agent_v2_lifecycle_events cascade;
-- drop table if exists public.program_agent_v2_generation_runs cascade;
-- drop table if exists public.program_agent_v2_week_revisions cascade;
-- drop table if exists public.program_agent_v2_programs cascade;
-- drop function if exists public.program_agent_v2_generation_runs_target_week_check();
-- drop function if exists public.program_agent_v2_week_revisions_immutable();
