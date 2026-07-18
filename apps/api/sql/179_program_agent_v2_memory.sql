-- Program Agent V2 Step 13 — evidence-backed coaching memory persistence.
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.program_agent_v2_memory_items (
  id uuid primary key default gen_random_uuid(),
  client_id text not null,
  coach_id text,
  coaching_relationship_id text,
  memory_type text not null,
  scope text not null check (scope in ('client', 'client_coach_relationship')),
  subject_type text not null,
  subject_key text not null,
  polarity text not null check (polarity in ('positive', 'negative', 'caution', 'neutral')),
  confidence text not null check (confidence in ('low', 'medium', 'high')),
  status text not null check (
    status in ('proposed', 'approved', 'rejected', 'superseded', 'expired')
  ),
  canonical_value_json jsonb not null,
  summary text not null,
  proposal_fingerprint char(64) not null check (proposal_fingerprint ~ '^[0-9a-f]{64}$'),
  memory_version integer not null default 1 check (memory_version >= 1),
  is_current boolean not null default true,
  requires_coach_review boolean not null default true,
  proposed_by text not null,
  proposed_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  rejected_by text,
  rejected_at timestamptz,
  rejection_reason text,
  superseded_by uuid references public.program_agent_v2_memory_items(id),
  superseded_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'approved' and approved_by is not null and approved_at is not null)
    or status <> 'approved'
  ),
  check (
    (status = 'rejected' and rejected_by is not null and rejected_at is not null and rejection_reason is not null)
    or status <> 'rejected'
  ),
  check (
    (status = 'superseded' and superseded_by is not null and superseded_at is not null and is_current = false)
    or status <> 'superseded'
  ),
  check (
    (status = 'expired' and is_current = false)
    or status <> 'expired'
  ),
  check (
    status not in ('rejected', 'superseded', 'expired') or is_current = false
  )
);

create unique index if not exists program_agent_v2_memory_items_current_key
  on public.program_agent_v2_memory_items (client_id, scope, memory_type, subject_type, subject_key)
  where is_current = true and status = 'approved';

create table if not exists public.program_agent_v2_memory_evidence (
  id uuid primary key default gen_random_uuid(),
  memory_item_id uuid not null references public.program_agent_v2_memory_items(id) on delete cascade,
  program_id uuid not null,
  week_revision_id uuid not null,
  compiled_results_fingerprint char(64) check (
    compiled_results_fingerprint is null or compiled_results_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  evidence_type text not null,
  workout_id text,
  slot_id text,
  exercise_id text,
  evidence_key text not null,
  evidence_json jsonb not null default '{}'::jsonb,
  evidence_fingerprint char(64) not null check (evidence_fingerprint ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (memory_item_id, evidence_fingerprint),
  unique (memory_item_id, evidence_key)
);

create table if not exists public.program_agent_v2_memory_events (
  id uuid primary key default gen_random_uuid(),
  memory_item_id uuid not null references public.program_agent_v2_memory_items(id) on delete cascade,
  client_id text not null,
  program_id uuid,
  week_revision_id uuid,
  event_type text not null,
  actor_id text not null,
  actor_type text not null check (actor_type in ('coach', 'client', 'system')),
  safe_details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists program_agent_v2_memory_events_item_created_idx
  on public.program_agent_v2_memory_events (memory_item_id, created_at desc);

create table if not exists public.program_agent_v2_memory_idempotency (
  actor_id text not null,
  client_id text not null,
  operation text not null,
  idempotency_key text not null,
  request_fingerprint text not null,
  result_ref text not null,
  bundle_json jsonb,
  created_at timestamptz not null default now(),
  unique (actor_id, client_id, operation, idempotency_key)
);

create index if not exists program_agent_v2_memory_idempotency_client_idx
  on public.program_agent_v2_memory_idempotency (client_id, created_at desc);

create or replace function public.program_agent_v2_memory_evidence_immutable()
returns trigger
language plpgsql
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'program_agent_v2 memory evidence is append-only';
  end if;
  return new;
end;
$$;

drop trigger if exists program_agent_v2_memory_evidence_immutable_trg
  on public.program_agent_v2_memory_evidence;

create trigger program_agent_v2_memory_evidence_immutable_trg
  before update or delete on public.program_agent_v2_memory_evidence
  for each row execute function public.program_agent_v2_memory_evidence_immutable();

create or replace function public.program_agent_v2_memory_items_immutable()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and old.status = 'approved' then
    if new.canonical_value_json is distinct from old.canonical_value_json
      or new.client_id is distinct from old.client_id
      or new.scope is distinct from old.scope
      or new.subject_type is distinct from old.subject_type
      or new.subject_key is distinct from old.subject_key
      or new.memory_type is distinct from old.memory_type
      or new.proposal_fingerprint is distinct from old.proposal_fingerprint
    then
      raise exception 'approved memory identity and canonical value are immutable';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists program_agent_v2_memory_items_immutable_trg
  on public.program_agent_v2_memory_items;

create trigger program_agent_v2_memory_items_immutable_trg
  before update on public.program_agent_v2_memory_items
  for each row execute function public.program_agent_v2_memory_items_immutable();

alter table public.program_agent_v2_memory_items enable row level security;
alter table public.program_agent_v2_memory_evidence enable row level security;
alter table public.program_agent_v2_memory_events enable row level security;
alter table public.program_agent_v2_memory_idempotency enable row level security;

comment on table public.program_agent_v2_memory_items is
  'Coach-approved longitudinal coaching memory items with optimistic memory_version.';

-- rollback:
-- drop table if exists public.program_agent_v2_memory_idempotency cascade;
-- drop table if exists public.program_agent_v2_memory_events cascade;
-- drop table if exists public.program_agent_v2_memory_evidence cascade;
-- drop table if exists public.program_agent_v2_memory_items cascade;
-- drop function if exists public.program_agent_v2_memory_evidence_immutable();
-- drop function if exists public.program_agent_v2_memory_items_immutable();
