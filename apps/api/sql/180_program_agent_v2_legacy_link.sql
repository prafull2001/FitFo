-- Program Agent V2 — legacy coaching program link + client pointer.
-- Safe to re-run.

alter table public.program_agent_v2_programs
  add column if not exists source_legacy_program_id text,
  add column if not exists replaces_legacy_program_id text,
  add column if not exists migration_origin text,
  add column if not exists switched_to_v2_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'program_agent_v2_programs_migration_origin_check'
  ) then
    alter table public.program_agent_v2_programs
      add constraint program_agent_v2_programs_migration_origin_check
      check (
        migration_origin is null
        or migration_origin in ('regenerate', 'plan_review', 'manual')
      );
  end if;
end $$;

create table if not exists public.program_agent_v2_client_pointers (
  client_id text primary key,
  coaching_relationship_id text not null,
  active_lifecycle_program_id uuid references public.program_agent_v2_programs(id) on delete set null,
  pending_lifecycle_program_id uuid references public.program_agent_v2_programs(id) on delete set null,
  pending_week_revision_id uuid references public.program_agent_v2_week_revisions(id) on delete set null,
  legacy_program_id text,
  updated_at timestamptz not null default now()
);

create index if not exists program_agent_v2_client_pointers_active_idx
  on public.program_agent_v2_client_pointers (active_lifecycle_program_id)
  where active_lifecycle_program_id is not null;

create index if not exists program_agent_v2_client_pointers_pending_idx
  on public.program_agent_v2_client_pointers (pending_lifecycle_program_id)
  where pending_lifecycle_program_id is not null;
