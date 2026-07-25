-- Isolated deterministic programming for low_tier ($30 community) members.
-- This schema intentionally has no foreign keys or triggers into Program Agent V2.

create extension if not exists pgcrypto;

create or replace function public.set_community_programming_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table if not exists public.community_program_templates (
  id text primary key,
  template_code text not null unique,
  split_code text not null check (split_code in ('FB_FB', 'UL_FB', 'ULUL', 'PPLUL', 'PPLPPL')),
  template_family text not null check (
    template_family in (
      'beginner_full_gym',
      'standard_full_gym',
      'dumbbells_bench',
      'bodyweight_bands'
    )
  ),
  name text not null,
  description text null,
  training_days_per_week integer not null check (training_days_per_week between 2 and 6),
  version integer not null check (version >= 1),
  is_active boolean not null default true,
  template_data jsonb not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.community_programming_intakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  membership_tier text not null default 'low_tier' check (membership_tier = 'low_tier'),
  training_days_per_week integer not null check (training_days_per_week between 2 and 6),
  preferred_training_days jsonb not null,
  goal text not null check (
    goal in ('build_muscle', 'lose_fat', 'get_stronger', 'general_fitness')
  ),
  experience_level text not null check (experience_level in ('beginner', 'experienced')),
  equipment_level text not null check (
    equipment_level in ('full_gym', 'dumbbells_bench', 'bodyweight_bands')
  ),
  has_movement_restrictions boolean not null default false,
  pain_regions jsonb not null default '[]'::jsonb,
  restriction_notes text null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id)
);

create table if not exists public.community_user_programs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  membership_tier text not null default 'low_tier' check (membership_tier = 'low_tier'),
  source_type text not null default 'community_30_template'
    check (source_type = 'community_30_template'),
  template_id text not null references public.community_program_templates (id),
  template_version integer not null,
  template_snapshot jsonb not null,
  split_code text not null check (split_code in ('FB_FB', 'UL_FB', 'ULUL', 'PPLUL', 'PPLPPL')),
  template_family text not null,
  status text not null default 'active'
    check (status in ('active', 'paused', 'deload', 'replaced', 'completed')),
  start_date date not null default current_date,
  preferred_training_days jsonb not null,
  program_days jsonb not null,
  current_cycle_number integer not null default 1 check (current_cycle_number >= 1),
  completed_sessions integer not null default 0 check (completed_sessions >= 0),
  deload_active boolean not null default false,
  deload_start_date date null,
  deload_remaining_sessions integer not null default 0 check (deload_remaining_sessions >= 0),
  poor_recovery_streak integer not null default 0 check (poor_recovery_streak >= 0),
  declining_performance_streak integer not null default 0
    check (declining_performance_streak >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists community_user_programs_one_active_idx
  on public.community_user_programs (user_id)
  where status in ('active', 'deload');

create index if not exists community_user_programs_user_created_idx
  on public.community_user_programs (user_id, created_at desc);

create table if not exists public.community_user_program_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_program_id uuid not null references public.community_user_programs (id) on delete cascade,
  day_index integer not null check (day_index between 0 and 5),
  order_index integer not null check (order_index between 0 and 9),
  original_exercise_id text not null,
  active_exercise_id text null,
  exercise_definition jsonb not null,
  disabled boolean not null default false,
  substitution_reason text null,
  current_weight numeric(10, 2) null check (current_weight is null or current_weight >= 0),
  current_target_reps integer not null check (current_target_reps between 1 and 100),
  consecutive_full_misses integer not null default 0 check (consecutive_full_misses >= 0),
  min_reps integer not null check (min_reps between 1 and 100),
  max_reps integer not null check (max_reps between min_reps and 100),
  weight_increment numeric(10, 2) not null default 5 check (weight_increment >= 0),
  previous_performance jsonb null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_program_id, day_index, order_index)
);

create index if not exists community_program_exercises_program_day_idx
  on public.community_user_program_exercises (user_program_id, day_index, order_index);

create table if not exists public.community_workout_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_program_id uuid not null references public.community_user_programs (id) on delete cascade,
  session_index integer not null check (session_index >= 0),
  program_day_index integer not null check (program_day_index between 0 and 5),
  exercise_assignment_id uuid not null
    references public.community_user_program_exercises (id) on delete restrict,
  prescribed_weight numeric(10, 2) null,
  prescribed_min_reps integer not null,
  prescribed_max_reps integer not null,
  completed_weight numeric(10, 2) not null check (completed_weight >= 0),
  set_1_reps integer not null check (set_1_reps between 0 and 100),
  set_2_reps integer not null check (set_2_reps between 0 and 100),
  pain_reported boolean not null default false,
  pain_region text null,
  note text null,
  progression_action text not null,
  progression_explanation text not null,
  completed_at timestamptz not null default timezone('utc', now()),
  unique (user_program_id, session_index, exercise_assignment_id)
);

create index if not exists community_workout_logs_program_session_idx
  on public.community_workout_logs (user_program_id, session_index, program_day_index);

create table if not exists public.community_weekly_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_program_id uuid not null references public.community_user_programs (id) on delete cascade,
  workouts_completed integer not null check (workouts_completed between 0 and 6),
  performance_trend text not null check (performance_trend in ('improving', 'same', 'declining')),
  recovery_rating text not null check (recovery_rating in ('good', 'average', 'poor')),
  joint_pain_reported boolean not null default false,
  pain_regions jsonb not null default '[]'::jsonb,
  painful_exercise_ids jsonb not null default '[]'::jsonb,
  pain_note text null,
  requested_training_days integer null check (
    requested_training_days is null or requested_training_days between 2 and 6
  ),
  resulting_actions jsonb not null default '[]'::jsonb,
  explanation text not null,
  submitted_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists community_checkins_user_submitted_idx
  on public.community_weekly_checkins (user_id, submitted_at desc);

create table if not exists public.community_program_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_program_id uuid not null references public.community_user_programs (id) on delete cascade,
  exercise_assignment_id uuid null
    references public.community_user_program_exercises (id) on delete set null,
  adjustment_type text not null check (
    adjustment_type in (
      'weight_increase',
      'rep_increase',
      'hold',
      'weight_reduction',
      'exercise_substitution',
      'exercise_disabled',
      'deload',
      'deload_complete',
      'split_change'
    )
  ),
  previous_value jsonb null,
  new_value jsonb null,
  reason_code text not null,
  explanation text not null,
  effective_date date not null default current_date,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists community_adjustments_program_created_idx
  on public.community_program_adjustments (user_program_id, created_at desc);

create table if not exists public.community_program_transitions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  previous_program_id uuid not null
    references public.community_user_programs (id) on delete restrict,
  next_program_id uuid not null references public.community_user_programs (id) on delete restrict,
  previous_split_code text not null,
  next_split_code text not null,
  reason_code text not null,
  progression_history_preserved jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.community_program_review_flags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_program_id uuid not null references public.community_user_programs (id) on delete cascade,
  exercise_assignment_id uuid null
    references public.community_user_program_exercises (id) on delete set null,
  reason_code text not null,
  pain_region text null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default timezone('utc', now()),
  resolved_at timestamptz null
);

drop trigger if exists community_programming_intakes_updated_at
  on public.community_programming_intakes;
create trigger community_programming_intakes_updated_at
before update on public.community_programming_intakes
for each row execute function public.set_community_programming_updated_at();

drop trigger if exists community_program_templates_updated_at
  on public.community_program_templates;
create trigger community_program_templates_updated_at
before update on public.community_program_templates
for each row execute function public.set_community_programming_updated_at();

drop trigger if exists community_user_programs_updated_at
  on public.community_user_programs;
create trigger community_user_programs_updated_at
before update on public.community_user_programs
for each row execute function public.set_community_programming_updated_at();

drop trigger if exists community_user_program_exercises_updated_at
  on public.community_user_program_exercises;
create trigger community_user_program_exercises_updated_at
before update on public.community_user_program_exercises
for each row execute function public.set_community_programming_updated_at();

-- All access goes through authenticated FastAPI endpoints using the service role.
-- RLS prevents clients from bypassing entitlement checks with direct table access.
alter table public.community_program_templates enable row level security;
alter table public.community_programming_intakes enable row level security;
alter table public.community_user_programs enable row level security;
alter table public.community_user_program_exercises enable row level security;
alter table public.community_workout_logs enable row level security;
alter table public.community_weekly_checkins enable row level security;
alter table public.community_program_adjustments enable row level security;
alter table public.community_program_transitions enable row level security;
alter table public.community_program_review_flags enable row level security;

revoke all on table public.community_program_templates from anon, authenticated;
revoke all on table public.community_programming_intakes from anon, authenticated;
revoke all on table public.community_user_programs from anon, authenticated;
revoke all on table public.community_user_program_exercises from anon, authenticated;
revoke all on table public.community_workout_logs from anon, authenticated;
revoke all on table public.community_weekly_checkins from anon, authenticated;
revoke all on table public.community_program_adjustments from anon, authenticated;
revoke all on table public.community_program_transitions from anon, authenticated;
revoke all on table public.community_program_review_flags from anon, authenticated;
