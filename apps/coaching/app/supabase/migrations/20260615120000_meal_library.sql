-- Meal recommendation system.
--
-- meal_templates: the shared library of recommended meals (suggestions, not
-- prescriptions). coach_id null = global/shared across coaches. Service-role
-- only (read via the meal-recommend edge function, never anon PostgREST).
--
-- nutrition_targets gets a per-meal split (meal_plan) and meals_per_day so the
-- daily macro target can be shown and recommended against meal by meal.

create table if not exists meal_templates (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid references coaches(id) on delete cascade,
  meal_slot text not null check (meal_slot in ('breakfast','lunch','dinner','snack')),
  name text not null,
  description text,
  kcal int not null,
  protein_g int not null,
  carbs_g int not null,
  fat_g int not null,
  fiber_g int,
  prep_minutes int,
  ingredients jsonb not null default '[]'::jsonb,
  recipe text,
  tags text[] not null default '{}',
  size text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_meal_templates_slot on meal_templates(meal_slot) where is_active;

alter table meal_templates enable row level security;
-- No permissive policies: service role only. The meal-recommend function reads it.

comment on table meal_templates is
  'Recommended-meal library (suggestions, not medical advice). coach_id null = global. Read via the meal-recommend edge function.';

alter table nutrition_targets add column if not exists meal_plan jsonb;
alter table nutrition_targets add column if not exists meals_per_day int;

comment on column nutrition_targets.meal_plan is
  'Per-meal macro split: { meals_per_day, slots: [{ slot, kcal, protein_g, carbs_g, fat_g }] }. Computed from the daily target; coach-overridable.';
