-- Workout templates: per-session reusable building blocks for the program editor.
--
-- Trainerize-style: a coach picks a template (e.g. "Push day A") and drops it
-- into one day of a multi-week program. Templates carry only a single session
-- worth of exercises with full set schemes; the program editor stitches them
-- together into the program weeks jsonb.
--
-- Two visibility tiers:
--   - is_global=true, coach_id=null      shared library all coaches see
--   - is_global=false, coach_id=<uuid>   coach's private library
--
-- The exercises jsonb shape:
--   [{ exercise_name: string,
--      sets: [{ reps: int|"8-10", rpe: number, rest_sec: int, notes: string }],
--      notes: string }]
--
-- RLS: service-role (edge functions) reads/writes. No direct anon access; the
-- workout-template-list/save functions are the gateways.

create table if not exists workout_templates (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid references coaches(id) on delete cascade,
  name text not null,
  category text check (category is null or category in ('push','pull','legs','upper','lower','full_body','conjugate','metcon','accessory','hypertrophy','strength','mobility')),
  est_duration_min int,
  exercises jsonb not null default '[]'::jsonb,
  -- shape: [{exercise_name: string, sets: [{reps: int|"8-10", rpe: number, rest_sec: int, notes: string}], notes: string}]
  tags text[] default '{}',
  is_global boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_workout_templates_global on workout_templates(category) where is_global = true;
create index if not exists idx_workout_templates_coach on workout_templates(coach_id) where coach_id is not null;

alter table workout_templates enable row level security;
