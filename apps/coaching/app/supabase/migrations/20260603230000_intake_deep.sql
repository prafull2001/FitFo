-- Deep intake expansion. The original intake_responses table captured a thin
-- 6-step quiz (goal, schedule, equipment, body, food, history). The deeper
-- intake captures everything a real coach needs before writing a program:
-- measurements, current lifts, mobility flags, nutrition habits, sleep,
-- health flags, psychology, comms preferences, consents.
--
-- All new columns are nullable so existing in-flight intakes don't break.
-- Long-form narrative fields are text; structured collections are jsonb.

alter table intake_responses
  -- Goal depth
  add column if not exists secondary_goals     jsonb,
  add column if not exists goal_weight_lbs     numeric(6,2),
  add column if not exists goal_target_date    date,
  add column if not exists twelve_month_identity text,
  add column if not exists past_attempts_at_goal text,

  -- Body composition deep
  add column if not exists waist_in            numeric(5,2),
  add column if not exists hip_in              numeric(5,2),
  add column if not exists chest_in            numeric(5,2),
  add column if not exists thigh_in            numeric(5,2),
  add column if not exists arm_in              numeric(5,2),

  -- Training history
  add column if not exists years_lifting       smallint,
  add column if not exists years_consistent    smallint,
  add column if not exists one_rm_squat_lbs    numeric(6,1),
  add column if not exists one_rm_bench_lbs    numeric(6,1),
  add column if not exists one_rm_deadlift_lbs numeric(6,1),
  add column if not exists one_rm_ohp_lbs      numeric(6,1),
  add column if not exists training_style_preference text,
  add column if not exists current_split       text,
  add column if not exists cardio_minutes_per_week smallint,
  add column if not exists past_coaching_history text,

  -- Movement screen deep
  add column if not exists pain_aggravators    text,
  add column if not exists mobility_flags      jsonb,
  add column if not exists doctor_cleared      boolean,
  add column if not exists pregnancy_status    text,
  add column if not exists menstrual_tracking_opt_in boolean default false,

  -- Nutrition deep
  add column if not exists eating_pattern      text,
  add column if not exists food_allergies      jsonb,
  add column if not exists cooking_ability     text,
  add column if not exists eating_out_per_week smallint,
  add column if not exists alcohol_drinks_per_week smallint,
  add column if not exists caffeine_mg_per_day smallint,
  add column if not exists water_oz_per_day    smallint,
  add column if not exists supplements         jsonb,
  add column if not exists estimated_daily_calories integer,

  -- Sleep + recovery + lifestyle
  add column if not exists sleep_consistency   text,
  add column if not exists stress_level        smallint,
  add column if not exists stress_sources      text,
  add column if not exists job_activity        text,
  add column if not exists daily_steps_estimate integer,
  add column if not exists recovery_practices  jsonb,

  -- Health flags
  add column if not exists medications         text,
  add column if not exists chronic_conditions  jsonb,

  -- Psychology + program affinity
  add column if not exists coach_voice_preference text,
  add column if not exists quit_triggers       text,
  add column if not exists best_program_experience text,
  add column if not exists worst_program_experience text,

  -- Comms + cadence preferences
  add column if not exists comms_best_time     text,
  add column if not exists voice_notes_welcome boolean default true,
  add column if not exists push_workout_reminders boolean default true,
  add column if not exists push_daily_checkin_reminder boolean default true,
  add column if not exists check_in_cadence_pref text,
  add column if not exists weighin_cadence_pref text,
  add column if not exists measurements_cadence_pref text,
  add column if not exists photos_cadence_pref text,

  -- Consents (legal-adjacent; coaches asked these be explicit at intake)
  add column if not exists consent_18plus      boolean default false,
  add column if not exists consent_doctor_consulted boolean default false,
  add column if not exists consent_coaching_not_medical boolean default false,
  add column if not exists consent_data_use    boolean default false;

-- Helpful indexes for coach-side reads
create index if not exists idx_intake_responses_client_completed
  on intake_responses (client_id, completed_at desc)
  where client_id is not null;

-- Progress photos table. Storage integration deferred. URL field accepts
-- supabase storage public URLs OR base64 placeholder for week-1 photos.
create table if not exists intake_photos (
  id           uuid primary key default gen_random_uuid(),
  intake_id    uuid references intake_responses(id) on delete cascade,
  client_id    uuid references clients(id) on delete cascade,
  photo_url    text not null,
  angle        text not null check (angle in ('front','side','back','other')),
  taken_at     date,
  created_at   timestamptz not null default now()
);

create index if not exists idx_intake_photos_client_taken
  on intake_photos (client_id, taken_at desc nulls last);

-- The clients table mirrors a small baseline snapshot for fast read paths.
-- Extend it with goal_target_date so the Today card can show "wedding in
-- 12 weeks" countdown context without joining intake_responses every render.
alter table clients
  add column if not exists goal_target_date date;

comment on table intake_photos is 'Optional progress photos collected at intake (week 0). Coach prompts for week 1 + monthly check-ins. Storage backend TBD.';
comment on column intake_responses.coach_voice_preference is 'cheerleader | drill_sergeant | professor | friend, shapes coach voice-note tone';
comment on column intake_responses.pregnancy_status is 'none | pregnant | postpartum | breastfeeding, gates programming around constraints';
