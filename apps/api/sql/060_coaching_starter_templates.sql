-- ============================================================================
-- 060_coaching_starter_templates.sql
-- Seed a small GLOBAL starter-template library (coach_id IS NULL) so every coach
-- — including brand-new ones with no templates of their own — can pick a
-- ready-made plan, send it as-is, or customize it for a client.
--
-- These are reusable templates: is_template = true, client_id null, status
-- 'draft'. list_templates() returns them alongside a coach's own templates;
-- assign_template_to_client() clones them into a client's active program.
--
-- Idempotent: each insert is guarded by NOT EXISTS on (name, global, template),
-- so re-running the migration won't create duplicates.
-- ============================================================================

insert into coaching_programs (coach_id, name, program_type, sessions_per_week, is_template, status, weeks)
select null,
       'Starter — Full Body (3 Day)',
       'general',
       3,
       true,
       'draft',
       '[
         {"week": 1, "label": "Week 1", "workouts": [
           {"day": 1, "name": "Full Body A", "exercises": [
             {"name": "Back Squat", "sets": "3", "reps": "8-10", "notes": "RPE 7"},
             {"name": "Bench Press", "sets": "3", "reps": "8-10", "notes": ""},
             {"name": "Lat Pulldown", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Plank", "sets": "3", "reps": "30-45s", "notes": "Brace hard"}
           ]},
           {"day": 2, "name": "Full Body B", "exercises": [
             {"name": "Romanian Deadlift", "sets": "3", "reps": "8-10", "notes": ""},
             {"name": "Overhead Press", "sets": "3", "reps": "8-10", "notes": ""},
             {"name": "Seated Cable Row", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Hanging Knee Raise", "sets": "3", "reps": "10-12", "notes": ""}
           ]},
           {"day": 3, "name": "Full Body C", "exercises": [
             {"name": "Leg Press", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Incline Dumbbell Press", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Dumbbell Row", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Cable Curl", "sets": "3", "reps": "12-15", "notes": ""}
           ]}
         ]}
       ]'::jsonb
where not exists (
  select 1 from coaching_programs
  where is_template = true and coach_id is null and name = 'Starter — Full Body (3 Day)'
);

insert into coaching_programs (coach_id, name, program_type, sessions_per_week, is_template, status, weeks)
select null,
       'Mass — Upper / Lower (4 Day)',
       'hypertrophy',
       4,
       true,
       'draft',
       '[
         {"week": 1, "label": "Week 1", "workouts": [
           {"day": 1, "name": "Upper A", "exercises": [
             {"name": "Bench Press", "sets": "4", "reps": "6-8", "notes": "RPE 8"},
             {"name": "Pull-Up", "sets": "4", "reps": "6-10", "notes": "Add load if easy"},
             {"name": "Seated Dumbbell Press", "sets": "3", "reps": "8-12", "notes": ""},
             {"name": "Seated Cable Row", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Cable Curl", "sets": "3", "reps": "12-15", "notes": ""}
           ]},
           {"day": 2, "name": "Lower A", "exercises": [
             {"name": "Back Squat", "sets": "4", "reps": "6-8", "notes": "RPE 8"},
             {"name": "Romanian Deadlift", "sets": "3", "reps": "8-10", "notes": ""},
             {"name": "Leg Press", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Seated Leg Curl", "sets": "3", "reps": "12-15", "notes": ""},
             {"name": "Standing Calf Raise", "sets": "4", "reps": "12-15", "notes": ""}
           ]},
           {"day": 3, "name": "Upper B", "exercises": [
             {"name": "Overhead Press", "sets": "4", "reps": "6-8", "notes": ""},
             {"name": "Incline Dumbbell Press", "sets": "3", "reps": "8-12", "notes": ""},
             {"name": "Lat Pulldown", "sets": "3", "reps": "10-12", "notes": ""},
             {"name": "Face Pull", "sets": "3", "reps": "15-20", "notes": ""},
             {"name": "Triceps Pushdown", "sets": "3", "reps": "12-15", "notes": ""}
           ]},
           {"day": 4, "name": "Lower B", "exercises": [
             {"name": "Deadlift", "sets": "3", "reps": "5", "notes": "RPE 8"},
             {"name": "Front Squat", "sets": "3", "reps": "8-10", "notes": ""},
             {"name": "Walking Lunge", "sets": "3", "reps": "10-12", "notes": "Per leg"},
             {"name": "Leg Extension", "sets": "3", "reps": "12-15", "notes": ""},
             {"name": "Seated Calf Raise", "sets": "4", "reps": "15-20", "notes": ""}
           ]}
         ]}
       ]'::jsonb
where not exists (
  select 1 from coaching_programs
  where is_template = true and coach_id is null and name = 'Mass — Upper / Lower (4 Day)'
);

insert into coaching_programs (coach_id, name, program_type, sessions_per_week, is_template, status, weeks)
select null,
       'Tryout — 1 Week Intro (3 Day)',
       'general',
       3,
       true,
       'draft',
       '[
         {"week": 1, "label": "Intro Week", "workouts": [
           {"day": 1, "name": "Push", "exercises": [
             {"name": "Machine Chest Press", "sets": "2", "reps": "10-12", "notes": "Leave 3 in the tank"},
             {"name": "Seated Dumbbell Press", "sets": "2", "reps": "10-12", "notes": ""},
             {"name": "Triceps Pushdown", "sets": "2", "reps": "12-15", "notes": ""}
           ]},
           {"day": 2, "name": "Pull", "exercises": [
             {"name": "Lat Pulldown", "sets": "2", "reps": "10-12", "notes": ""},
             {"name": "Seated Cable Row", "sets": "2", "reps": "10-12", "notes": ""},
             {"name": "Cable Curl", "sets": "2", "reps": "12-15", "notes": ""}
           ]},
           {"day": 3, "name": "Legs", "exercises": [
             {"name": "Leg Press", "sets": "2", "reps": "10-12", "notes": ""},
             {"name": "Seated Leg Curl", "sets": "2", "reps": "12-15", "notes": ""},
             {"name": "Standing Calf Raise", "sets": "2", "reps": "12-15", "notes": ""}
           ]}
         ]}
       ]'::jsonb
where not exists (
  select 1 from coaching_programs
  where is_template = true and coach_id is null and name = 'Tryout — 1 Week Intro (3 Day)'
);
