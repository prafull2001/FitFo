-- 033_exercise_catalog.sql
-- Moves the server-side exercise catalog into Postgres so it can be
-- managed without a code deploy. The Python hardcoded catalog remains
-- as a fallback (see exercise_catalog.py EXERCISE_CATALOG_FROM_DB flag).

-- ─── pg_trgm (safe to enable if not already present) ───────────────
create extension if not exists pg_trgm;

-- ─── exercises ───────────────────────────────────────────────────────
create table if not exists public.exercises (
  id text primary key,
  name text not null,
  coarse_group text not null,
  primary_muscles text[] not null default '{}',
  secondary_muscles text[] not null default '{}',
  equipment text[] not null default '{}',
  movement text not null default 'isolation',
  default_sets int not null default 3,
  default_reps int not null default 10,
  default_rest_sec int not null default 90,
  default_duration_sec int null,
  unilateral boolean not null default false,
  image_key text null,
  status text not null default 'approved',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint exercises_coarse_group_chk
    check (coarse_group in ('chest','back','shoulders','arms','legs','core','cardio','mobility')),
  constraint exercises_movement_chk
    check (movement in ('compound','isolation','cardio','mobility','stability')),
  constraint exercises_status_chk
    check (status in ('draft','approved','deprecated'))
);

-- ─── exercise_aliases ────────────────────────────────────────────────
create table if not exists public.exercise_aliases (
  id uuid primary key default gen_random_uuid(),
  exercise_id text not null references public.exercises(id) on delete cascade,
  alias text not null,
  alias_normalized text not null,
  confidence_weight numeric not null default 1.0,
  created_at timestamptz not null default now(),
  constraint exercise_aliases_unique_normalized unique (exercise_id, alias_normalized)
);

-- ─── Indexes ─────────────────────────────────────────────────────────
create index if not exists exercises_name_trgm_idx
  on public.exercises using gin (name gin_trgm_ops);

create index if not exists exercises_status_sort_idx
  on public.exercises (status, sort_order, id);

create index if not exists exercises_coarse_group_idx
  on public.exercises (coarse_group, status);

create index if not exists exercise_aliases_exercise_id_idx
  on public.exercise_aliases (exercise_id);

create index if not exists exercise_aliases_normalized_trgm_idx
  on public.exercise_aliases using gin (alias_normalized gin_trgm_ops);

-- ─── updated_at trigger (reuses set_corpus_updated_at from 011) ──────
drop trigger if exists exercises_set_updated_at on public.exercises;
create trigger exercises_set_updated_at
  before update on public.exercises
  for each row execute function public.set_corpus_updated_at();

-- ─── RLS ─────────────────────────────────────────────────────────────
alter table public.exercises enable row level security;
alter table public.exercise_aliases enable row level security;

create policy "anon_read_approved_exercises"
  on public.exercises for select
  to anon, authenticated
  using (status = 'approved');

create policy "anon_read_approved_aliases"
  on public.exercise_aliases for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.exercises e
      where e.id = exercise_id and e.status = 'approved'
    )
  );
