-- ============================================================================
-- Custom foods + exercise swaps + chatbot session log
-- ============================================================================

-- ---------- Custom foods clients add themselves --------------------------
create table if not exists custom_foods (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references clients(id) on delete cascade,
  name          text not null,
  brand         text,
  serving_g     numeric(8,2) not null default 100,
  serving_label text not null default '100g',
  calories      int not null,
  protein_g     numeric(6,1) not null default 0,
  carbs_g       numeric(6,1) not null default 0,
  fat_g         numeric(6,1) not null default 0,
  fiber_g       numeric(6,1),
  sugar_g       numeric(6,1),
  sodium_mg     int,
  is_recipe     boolean not null default false,        -- if true, this is a multi-ingredient meal saved as one "food"
  created_at    timestamptz not null default now()
);
create index if not exists idx_custom_foods_client on custom_foods(client_id, name);
alter table custom_foods enable row level security;

-- ---------- Exercise swap reference (substitution map) -------------------
-- Each exercise can have suggested swaps. Globals seeded; coach can add per-coach.
create table if not exists exercise_swaps (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid references coaches(id) on delete cascade,
  exercise_name   text not null,
  alt_name        text not null,
  reason          text,     -- 'no_equipment', 'easier', 'harder', 'same_pattern'
  is_global       boolean not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists idx_swaps_exercise on exercise_swaps(exercise_name);
create index if not exists idx_swaps_global on exercise_swaps(is_global) where is_global = true;
alter table exercise_swaps enable row level security;

-- Seed global swaps for the most common exercises
insert into exercise_swaps (exercise_name, alt_name, reason, is_global) values
  -- Squat variants
  ('Goblet squat',           'DB front squat',     'same_pattern',  true),
  ('Goblet squat',           'Bodyweight squat',   'easier',        true),
  ('Goblet squat',           'Bulgarian split squat','harder',      true),
  ('Goblet squat',           'Box squat',          'easier',        true),
  ('Back squat',             'Front squat',        'same_pattern',  true),
  ('Back squat',             'Goblet squat',       'no_equipment',  true),
  ('Back squat',             'Bulgarian split squat','no_equipment',true),
  -- Hinge variants
  ('RDL (DB)',               'Single-leg RDL',     'harder',        true),
  ('RDL (DB)',               'Glute bridge',       'easier',        true),
  ('RDL (DB)',               'Good morning',       'same_pattern',  true),
  ('DB deadlift',            'Conventional deadlift','same_pattern', true),
  ('DB deadlift',            'Kettlebell deadlift','same_pattern',  true),
  ('DB deadlift',            'Glute bridge',       'easier',        true),
  -- Push variants
  ('DB bench press',         'Barbell bench press','same_pattern',  true),
  ('DB bench press',         'Push-up',            'no_equipment',  true),
  ('DB bench press',         'Floor press',        'no_bench',      true),
  ('DB bench press',         'Incline DB press',   'harder',        true),
  ('DB shoulder press',      'Barbell overhead press','same_pattern', true),
  ('DB shoulder press',      'Pike push-up',       'no_equipment',  true),
  ('Push-up',                'Knee push-up',       'easier',        true),
  ('Push-up',                'Decline push-up',    'harder',        true),
  -- Pull variants
  ('1-arm DB row',           'Bent-over row',      'same_pattern',  true),
  ('1-arm DB row',           'Inverted row',       'no_equipment',  true),
  ('1-arm DB row',           'Pull-up',            'harder',        true),
  ('Pull-up',                'Lat pulldown',       'easier',        true),
  ('Pull-up',                'Inverted row',       'easier',        true),
  ('Pull-up',                'Chin-up',            'easier',        true),
  -- Core
  ('Plank',                  'Side plank',         'same_pattern',  true),
  ('Plank',                  'Knee plank',         'easier',        true),
  ('Dead bug',               'Bird dog',           'same_pattern',  true),
  -- Conditioning
  ('Burpee',                 'Up-down',            'easier',        true),
  ('Burpee',                 'Mountain climber',   'easier',        true)
on conflict do nothing;

-- ---------- Exercise notes per session (already exists via workout_sessions.notes) ----
-- workout_sessions.notes ✅ already there
-- workout_logs.notes ✅ already there
-- No schema change needed; SPA wires them.

-- ---------- AI assistant conversation log -------------------------------
create table if not exists assistant_messages (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid references clients(id) on delete cascade,
  coach_id    uuid references coaches(id) on delete cascade,
  role        text not null check (role in ('user','assistant','system')),
  content     text not null,
  created_at  timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create index if not exists idx_assistant_client on assistant_messages(client_id, created_at);
alter table assistant_messages enable row level security;
