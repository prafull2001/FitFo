-- Program version history — an append-only audit of a coaching program's
-- ``weeks`` payload over time. Each edit (AI generation, AI natural-language
-- edit, manual editor save, or system-generated draft) can snapshot the new
-- weeks here so a coach can see how a plan evolved and, later, roll back.
--
-- This is additive: the live program still lives in coaching_programs.weeks.
-- Versioning is opt-in per write; see coaching_programs.record_program_version.

create table if not exists public.coaching_program_versions (
  id             uuid primary key default gen_random_uuid(),
  program_id     uuid not null references public.coaching_programs(id) on delete cascade,
  version_number int not null,
  weeks          jsonb not null default '[]'::jsonb,
  -- Provenance of this snapshot.
  source         text not null default 'coach_manual_edit'
                   check (source in (
                     'ai_generated',
                     'coach_ai_edit',
                     'coach_manual_edit',
                     'system_generated'
                   )),
  instruction    text,          -- coach's natural-language instruction (coach_ai_edit)
  diff           jsonb,         -- [{week, workout, change}] structural diff, when known
  warnings       jsonb,         -- [string] safety warnings surfaced at edit time
  created_by     uuid references public.coaching_coaches(id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (program_id, version_number)
);

create index if not exists idx_coaching_program_versions_program
  on public.coaching_program_versions (program_id, version_number desc);

alter table public.coaching_program_versions enable row level security;
alter table public.coaching_program_versions force row level security;
revoke all on public.coaching_program_versions from anon, authenticated;

comment on table public.coaching_program_versions is
  'Append-only history of coaching program weeks (ai_generated | coach_ai_edit | coach_manual_edit | system_generated).';
