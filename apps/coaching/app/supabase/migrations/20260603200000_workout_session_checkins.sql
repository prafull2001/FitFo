-- Workout session check-ins (pre and post)
--
-- Captures the client's self-report immediately before and after a workout.
-- Pre-workout: sleep, caffeine, stress, readiness. Post-workout: pumps, RIR
-- sense, soreness, plus the shared "stuck to plan / feeling / pains" trio.
--
-- Upsert key: (session_id, phase). A client gets one row per phase per
-- session so they can edit before submitting again.

create table if not exists workout_session_checkins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  session_id uuid references workout_sessions(id) on delete cascade,
  phase text not null check (phase in ('pre','post')),
  stuck_to_plan boolean,
  feeling_1to5 int check (feeling_1to5 between 1 and 5),
  pains text,
  -- pre-specific
  sleep_hours numeric(3,1),
  caffeine_mg int,
  stress_1to5 int check (stress_1to5 between 1 and 5),
  readiness_1to5 int check (readiness_1to5 between 1 and 5),
  -- post-specific
  pumps_1to5 int check (pumps_1to5 between 1 and 5),
  rir_sense text check (rir_sense is null or rir_sense in ('had_more_in_tank','exactly_right','pushed_past_plan')),
  soreness_post_1to5 int check (soreness_post_1to5 between 1 and 5),
  notes text,
  submitted_at timestamptz not null default now(),
  unique (session_id, phase)
);

create index if not exists idx_workout_checkins_client_date
  on workout_session_checkins(client_id, submitted_at desc);

alter table workout_session_checkins enable row level security;
