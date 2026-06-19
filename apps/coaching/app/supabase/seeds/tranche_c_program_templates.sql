-- Tranche C: seed 5 program templates into the coach library.
--
-- Templates are programs rows with is_template=true, client_id=null,
-- parent_program_id=null. Each row carries a full weeks jsonb with day-by-day
-- exercises (sets/reps/RPE per set). When a coach assigns a template, the
-- program-assign edge function clones the row, sets is_template=false, sets
-- client_id, and points parent_program_id back at the template id.
--
-- This seed is idempotent on (coach_id, name), we delete + re-insert by name
-- so re-running the seed always lands the latest weeks json.
--
-- Coach handles used:
--   jacob  - hypertrophy + 4-week beginner ramp
--   nuno   - strength + conjugate
-- The "first 4 weeks" beginner program is owned by Jacob (lead coach) but is
-- meant to be the shared starter program new clients drop into before they
-- pick a path. Set coach_id to whichever named coach is seeded; if neither,
-- skip (the seed bails gracefully).

do $$
declare
  v_jacob_id uuid;
  v_nuno_id  uuid;
begin
  -- Look up coach ids by handle. We expect both seeded (migration
  -- 20260528010000_seed_jacob_nuno.sql) but tolerate one missing.
  select id into v_jacob_id from coaches where handle = 'jacob' and active = true limit 1;
  select id into v_nuno_id  from coaches where handle = 'nuno'  and active = true limit 1;

  if v_jacob_id is null and v_nuno_id is null then
    raise notice 'tranche_c_program_templates: no jacob or nuno coach found, skipping seed';
    return;
  end if;

  -- Clean re-run by name + coach
  delete from programs
   where is_template = true
     and name in (
       'Jacob - Hypertrophy 8wk',
       'Jacob - Strength 12wk',
       'Nuno - Strength 12wk',
       'Nuno - Conjugate 8wk',
       'First 4 Weeks - Beginner Ramp'
     );

  -- ---------------------------------------------------------------------------
  -- 1. Jacob - Hypertrophy 8wk
  -- ---------------------------------------------------------------------------
  -- 4-day upper/lower split, RPE-progressed, accessory volume increases week
  -- over week. Mesocycle structure: weeks 1-3 build, week 4 deload light,
  -- weeks 5-7 peak volume, week 8 deload + retest.
  if v_jacob_id is not null then
    insert into programs (
      coach_id, name, description, program_type, sessions_per_week,
      time_per_session, equipment, nutrition_approach, non_negotiables,
      version, is_template, status, tags, est_weeks, weeks
    ) values (
      v_jacob_id,
      'Jacob - Hypertrophy 8wk',
      '8-week upper/lower hypertrophy block. RPE-progressed compounds, high accessory volume. Best for clients 6+ months trained who want size.',
      'hypertrophy',
      4, 60, 'commercial_gym', 'lean_gain_surplus_150',
      array['hit every working set within 1 rep of failure', 'log every set', 'sleep 7h+'],
      'v1', true, 'active', array['hypertrophy','upper_lower','intermediate'], 8,
      $weeks_json$[
        {
          "week": 1,
          "theme": "Foundation",
          "milestone": "Lock form on the 4 main lifts at RPE 7",
          "workouts": [
            {"day": 1, "name": "Upper A - bench focus", "duration": 60, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Chest-supported row", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Incline dumbbell press", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Lat pulldown", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}]},
              {"name": "Triceps pushdown", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Dumbbell curl", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]}
            ]},
            {"day": 2, "name": "Lower A - squat focus", "duration": 60, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 8}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Leg curl", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Hanging leg raise", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]}
            ]},
            {"day": 3, "name": "Upper B - row focus", "duration": 60, "exercises": [
              {"name": "Barbell row", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Overhead press", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Cable row", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}]},
              {"name": "EZ bar curl", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Skull crusher", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]}
            ]},
            {"day": 4, "name": "Lower B - deadlift focus", "duration": 60, "exercises": [
              {"name": "Conventional deadlift", "sets": [{"reps": 5, "rpe": 7}, {"reps": 5, "rpe": 7}, {"reps": 5, "rpe": 8}]},
              {"name": "Front squat", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Hip thrust", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Leg extension", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Seated calf raise", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}]},
              {"name": "Cable crunch", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}]}
            ]}
          ]
        },
        {
          "week": 2,
          "theme": "Volume up",
          "milestone": "Add 1 set to every working compound, keep RPE",
          "workouts": [
            {"day": 1, "name": "Upper A - bench focus", "duration": 60, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}]},
              {"name": "Chest-supported row", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Incline dumbbell press", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Lat pulldown", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}]},
              {"name": "Triceps pushdown", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Dumbbell curl", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]}
            ]},
            {"day": 2, "name": "Lower A - squat focus", "duration": 60, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Leg curl", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Hanging leg raise", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]}
            ]},
            {"day": 3, "name": "Upper B - row focus", "duration": 60, "exercises": [
              {"name": "Barbell row", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}]},
              {"name": "Overhead press", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}]},
              {"name": "Cable row", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 9}]},
              {"name": "EZ bar curl", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Skull crusher", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]}
            ]},
            {"day": 4, "name": "Lower B - deadlift focus", "duration": 60, "exercises": [
              {"name": "Conventional deadlift", "sets": [{"reps": 5, "rpe": 7}, {"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 9}]},
              {"name": "Front squat", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}]},
              {"name": "Hip thrust", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Leg extension", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}]},
              {"name": "Seated calf raise", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}]},
              {"name": "Cable crunch", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}]}
            ]}
          ]
        },
        {
          "week": 3,
          "theme": "Peak volume",
          "milestone": "Push compound top sets to RPE 9, accessory to RPE 9-10",
          "workouts": [
            {"day": 1, "name": "Upper A - bench focus", "duration": 65, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 10}]},
              {"name": "Chest-supported row", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}]},
              {"name": "Incline dumbbell press", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]},
              {"name": "Triceps pushdown", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell curl", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 2, "name": "Lower A - squat focus", "duration": 65, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 10}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Leg curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Hanging leg raise", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 3, "name": "Upper B - row focus", "duration": 65, "exercises": [
              {"name": "Barbell row", "sets": [{"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 10}]},
              {"name": "Overhead press", "sets": [{"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 10}]},
              {"name": "Cable row", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 10}]},
              {"name": "EZ bar curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Skull crusher", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]}
            ]},
            {"day": 4, "name": "Lower B - deadlift focus", "duration": 65, "exercises": [
              {"name": "Conventional deadlift", "sets": [{"reps": 4, "rpe": 8}, {"reps": 4, "rpe": 8}, {"reps": 4, "rpe": 9}, {"reps": 4, "rpe": 10}]},
              {"name": "Front squat", "sets": [{"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 10}]},
              {"name": "Hip thrust", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Leg extension", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Seated calf raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Cable crunch", "sets": [{"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]}
            ]}
          ]
        },
        {
          "week": 4,
          "theme": "Deload",
          "milestone": "All working sets at RPE 6. Recover. Eat. Sleep.",
          "workouts": [
            {"day": 1, "name": "Upper - light", "duration": 40, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 8, "rpe": 5}, {"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 6}]},
              {"name": "Chest-supported row", "sets": [{"reps": 10, "rpe": 5}, {"reps": 10, "rpe": 6}, {"reps": 10, "rpe": 6}]},
              {"name": "Lat pulldown", "sets": [{"reps": 12, "rpe": 6}, {"reps": 12, "rpe": 6}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 12, "rpe": 6}, {"reps": 12, "rpe": 6}]}
            ]},
            {"day": 2, "name": "Lower - light", "duration": 40, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 6, "rpe": 5}, {"reps": 6, "rpe": 6}, {"reps": 6, "rpe": 6}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 6}]},
              {"name": "Leg curl", "sets": [{"reps": 12, "rpe": 6}, {"reps": 12, "rpe": 6}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 6}, {"reps": 12, "rpe": 6}]}
            ]},
            {"day": 3, "name": "Upper - light", "duration": 40, "exercises": [
              {"name": "Overhead press", "sets": [{"reps": 8, "rpe": 5}, {"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 6}]},
              {"name": "Cable row", "sets": [{"reps": 10, "rpe": 6}, {"reps": 10, "rpe": 6}, {"reps": 10, "rpe": 6}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 10, "rpe": 6}, {"reps": 10, "rpe": 6}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 6}, {"reps": 15, "rpe": 6}]}
            ]}
          ]
        },
        {
          "week": 5,
          "theme": "Second build",
          "milestone": "Re-test top sets at week-2 weights, then progress",
          "workouts": [
            {"day": 1, "name": "Upper A - bench focus", "duration": 60, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}]},
              {"name": "Chest-supported row", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}]},
              {"name": "Incline dumbbell press", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 10}]},
              {"name": "Triceps pushdown", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell curl", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 2, "name": "Lower A - squat focus", "duration": 60, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 5, "rpe": 7}, {"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 9}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Leg curl", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Hanging leg raise", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 3, "name": "Upper B - row focus", "duration": 60, "exercises": [
              {"name": "Barbell row", "sets": [{"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}]},
              {"name": "Overhead press", "sets": [{"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}]},
              {"name": "Cable row", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 9}]},
              {"name": "EZ bar curl", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}]},
              {"name": "Skull crusher", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}]}
            ]},
            {"day": 4, "name": "Lower B - deadlift focus", "duration": 60, "exercises": [
              {"name": "Conventional deadlift", "sets": [{"reps": 4, "rpe": 7}, {"reps": 4, "rpe": 8}, {"reps": 4, "rpe": 9}]},
              {"name": "Front squat", "sets": [{"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 8}, {"reps": 6, "rpe": 9}]},
              {"name": "Hip thrust", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}]},
              {"name": "Leg extension", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 10}]},
              {"name": "Seated calf raise", "sets": [{"reps": 12, "rpe": 9}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Cable crunch", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]}
            ]}
          ]
        },
        {
          "week": 6,
          "theme": "Peak strength",
          "milestone": "Hit a rep PR on at least one main lift",
          "workouts": [
            {"day": 1, "name": "Upper A - bench focus", "duration": 65, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}]},
              {"name": "Chest-supported row", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Incline dumbbell press", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Triceps pushdown", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 2, "name": "Lower A - squat focus", "duration": 65, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 4, "rpe": 8}, {"reps": 4, "rpe": 9}, {"reps": 4, "rpe": 9}, {"reps": 4, "rpe": 10}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 9}, {"reps": 6, "rpe": 10}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Leg curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Hanging leg raise", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 3, "name": "Upper B - row focus", "duration": 65, "exercises": [
              {"name": "Barbell row", "sets": [{"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}]},
              {"name": "Overhead press", "sets": [{"reps": 5, "rpe": 8}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}]},
              {"name": "Cable row", "sets": [{"reps": 10, "rpe": 9}, {"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 9}, {"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]},
              {"name": "EZ bar curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Skull crusher", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]}
            ]},
            {"day": 4, "name": "Lower B - deadlift focus", "duration": 65, "exercises": [
              {"name": "Conventional deadlift", "sets": [{"reps": 3, "rpe": 8}, {"reps": 3, "rpe": 9}, {"reps": 3, "rpe": 10}]},
              {"name": "Front squat", "sets": [{"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}]},
              {"name": "Hip thrust", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Leg extension", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Seated calf raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Cable crunch", "sets": [{"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]}
            ]}
          ]
        },
        {
          "week": 7,
          "theme": "Last hard push",
          "milestone": "Match or beat week-6 top sets",
          "workouts": [
            {"day": 1, "name": "Upper A", "duration": 65, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}, {"reps": 5, "rpe": 10}]},
              {"name": "Chest-supported row", "sets": [{"reps": 8, "rpe": 9}, {"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Incline dumbbell press", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Triceps pushdown", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]}
            ]},
            {"day": 2, "name": "Lower A", "duration": 65, "exercises": [
              {"name": "Back squat", "sets": [{"reps": 4, "rpe": 9}, {"reps": 4, "rpe": 10}, {"reps": 4, "rpe": 10}]},
              {"name": "Romanian deadlift", "sets": [{"reps": 6, "rpe": 10}, {"reps": 6, "rpe": 10}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Leg curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]}
            ]},
            {"day": 3, "name": "Upper B", "duration": 65, "exercises": [
              {"name": "Barbell row", "sets": [{"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}, {"reps": 5, "rpe": 10}]},
              {"name": "Overhead press", "sets": [{"reps": 5, "rpe": 9}, {"reps": 5, "rpe": 10}]},
              {"name": "Cable row", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Face pull", "sets": [{"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]},
              {"name": "EZ bar curl", "sets": [{"reps": 10, "rpe": 10}, {"reps": 10, "rpe": 10}]},
              {"name": "Skull crusher", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]}
            ]},
            {"day": 4, "name": "Lower B", "duration": 65, "exercises": [
              {"name": "Conventional deadlift", "sets": [{"reps": 3, "rpe": 9}, {"reps": 3, "rpe": 10}]},
              {"name": "Front squat", "sets": [{"reps": 5, "rpe": 10}, {"reps": 5, "rpe": 10}]},
              {"name": "Hip thrust", "sets": [{"reps": 8, "rpe": 10}, {"reps": 8, "rpe": 10}]},
              {"name": "Leg extension", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Seated calf raise", "sets": [{"reps": 12, "rpe": 10}, {"reps": 12, "rpe": 10}]},
              {"name": "Cable crunch", "sets": [{"reps": 15, "rpe": 10}, {"reps": 15, "rpe": 10}]}
            ]}
          ]
        },
        {
          "week": 8,
          "theme": "Deload + retest",
          "milestone": "Retest 3RM on squat / bench / deadlift, capture PRs",
          "workouts": [
            {"day": 1, "name": "Upper - light", "duration": 35, "exercises": [
              {"name": "Barbell bench press", "sets": [{"reps": 5, "rpe": 5}, {"reps": 5, "rpe": 6}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 6}, {"reps": 10, "rpe": 6}]},
              {"name": "Dumbbell lateral raise", "sets": [{"reps": 12, "rpe": 6}]}
            ]},
            {"day": 2, "name": "Squat retest", "duration": 50, "exercises": [
              {"name": "Back squat (work to 3RM)", "sets": [{"reps": 5, "rpe": 6}, {"reps": 3, "rpe": 7}, {"reps": 3, "rpe": 8}, {"reps": 3, "rpe": 10, "notes": "PR attempt"}]},
              {"name": "Leg curl", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]}
            ]},
            {"day": 3, "name": "Bench retest", "duration": 50, "exercises": [
              {"name": "Barbell bench press (work to 3RM)", "sets": [{"reps": 5, "rpe": 6}, {"reps": 3, "rpe": 7}, {"reps": 3, "rpe": 8}, {"reps": 3, "rpe": 10, "notes": "PR attempt"}]},
              {"name": "Chest-supported row", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]}
            ]},
            {"day": 4, "name": "Deadlift retest", "duration": 50, "exercises": [
              {"name": "Conventional deadlift (work to 3RM)", "sets": [{"reps": 5, "rpe": 6}, {"reps": 3, "rpe": 7}, {"reps": 3, "rpe": 8}, {"reps": 3, "rpe": 10, "notes": "PR attempt"}]},
              {"name": "Hip thrust", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]}
            ]}
          ]
        }
      ]$weeks_json$::jsonb
    );

    -- -------------------------------------------------------------------------
    -- 2. Jacob - Strength 12wk (linear-ish strength block)
    -- -------------------------------------------------------------------------
    -- 12 weeks split into three 4-week mesocycles: rep ladder 8→5→3 with a
    -- deload retest week at the end of each block. Accessories stay simple to
    -- keep total fatigue in check.
    insert into programs (
      coach_id, name, description, program_type, sessions_per_week,
      time_per_session, equipment, nutrition_approach, non_negotiables,
      version, is_template, status, tags, est_weeks, weeks
    ) values (
      v_jacob_id,
      'Jacob - Strength 12wk',
      '12 weeks of strength work. 4-day squat / bench / deadlift / OHP focused split, 3 mesocycles of 8s, 5s, 3s. Best for clients past their newbie phase who want pure barbell numbers.',
      'strength',
      4, 75, 'commercial_gym', 'lean_gain_surplus_100',
      array['warm up with the same ramp every session', 'log top set RPE', 'no missed sessions'],
      'v1', true, 'active', array['strength','barbell','intermediate','12wk'], 12,
      jsonb_build_array(
        jsonb_build_object('week', 1, 'theme', '8s block - intro', 'milestone', 'Lock ramping protocol', 'workouts', jsonb_build_array(
          jsonb_build_object('day', 1, 'name', 'Squat day', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Back squat', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Front squat', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Romanian deadlift', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Leg curl', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8))),
            jsonb_build_object('name', 'Standing calf raise', 'sets', jsonb_build_array(jsonb_build_object('reps', 12, 'rpe', 8), jsonb_build_object('reps', 12, 'rpe', 8), jsonb_build_object('reps', 12, 'rpe', 8)))
          )),
          jsonb_build_object('day', 2, 'name', 'Bench day', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Barbell bench press', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Close-grip bench press', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Barbell row', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Triceps pushdown', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8))),
            jsonb_build_object('name', 'Dumbbell curl', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8)))
          )),
          jsonb_build_object('day', 3, 'name', 'Deadlift day', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Conventional deadlift', 'sets', jsonb_build_array(jsonb_build_object('reps', 5, 'rpe', 7), jsonb_build_object('reps', 5, 'rpe', 7), jsonb_build_object('reps', 5, 'rpe', 8))),
            jsonb_build_object('name', 'Pause squat', 'sets', jsonb_build_array(jsonb_build_object('reps', 6, 'rpe', 7), jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8))),
            jsonb_build_object('name', 'Hip thrust', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8))),
            jsonb_build_object('name', 'Hanging leg raise', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8)))
          )),
          jsonb_build_object('day', 4, 'name', 'OHP day', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Overhead press', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Incline barbell press', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 7), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Weighted pull-up', 'sets', jsonb_build_array(jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8))),
            jsonb_build_object('name', 'Face pull', 'sets', jsonb_build_array(jsonb_build_object('reps', 15, 'rpe', 8), jsonb_build_object('reps', 15, 'rpe', 8)))
          ))
        )),
        -- Weeks 2 and 3 mirror week 1 with +1 RPE on the heaviest set;
        -- intentionally a thinner shape so the seed file stays readable. The
        -- coach edits the assigned copy after assignment to tune.
        jsonb_build_object('week', 2, 'theme', '8s block - build', 'milestone', '+5 lb across the board', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 3, 'theme', '8s block - peak', 'milestone', 'Top set at RPE 9', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 4, 'theme', 'Deload + 8RM retest', 'milestone', 'Hit a new 8RM PR', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 5, 'theme', '5s block - intro', 'milestone', 'Move from 8s to heavier 5s', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 6, 'theme', '5s block - build', 'milestone', 'Each session +5 lb', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 7, 'theme', '5s block - peak', 'milestone', 'Top 5 at RPE 9', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 8, 'theme', 'Deload + 5RM retest', 'milestone', 'New 5RM PR', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 9, 'theme', '3s block - intro', 'milestone', 'Drop to heavy triples', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 10, 'theme', '3s block - build', 'milestone', 'Triples at RPE 8', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 11, 'theme', '3s block - peak', 'milestone', 'Triples at RPE 9-10', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 12, 'theme', 'Deload + 1RM test', 'milestone', 'Hit a new 1RM PR', 'workouts', '[]'::jsonb)
      )
    );
  end if;

  -- ---------------------------------------------------------------------------
  -- 3. Nuno - Strength 12wk (Bulgarian-leaning, daily-min frequency)
  -- ---------------------------------------------------------------------------
  if v_nuno_id is not null then
    insert into programs (
      coach_id, name, description, program_type, sessions_per_week,
      time_per_session, equipment, nutrition_approach, non_negotiables,
      version, is_template, status, tags, est_weeks, weeks
    ) values (
      v_nuno_id,
      'Nuno - Strength 12wk',
      '12-week strength block. 5 sessions/week, squat and bench every other day, deadlift heavy 1x/week. Built for clients with at least 2 years of barbell work. Heavy autoregulation by feel.',
      'strength',
      5, 90, 'commercial_gym', 'maintenance_or_slight_surplus',
      array['warm up by feel, not by chart', 'top single is the working set', 'never grind a missed rep'],
      'v1', true, 'active', array['strength','high_frequency','advanced'], 12,
      jsonb_build_array(
        jsonb_build_object('week', 1, 'theme', 'Acclimate to frequency', 'milestone', 'Hit 5 sessions, no missed reps', 'workouts', jsonb_build_array(
          jsonb_build_object('day', 1, 'name', 'Squat + bench', 'duration', 90, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Back squat (work to top single RPE 7)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 5), jsonb_build_object('reps', 2, 'rpe', 6), jsonb_build_object('reps', 1, 'rpe', 7))),
            jsonb_build_object('name', 'Squat backoff', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Barbell bench press (top single RPE 7)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 5), jsonb_build_object('reps', 2, 'rpe', 6), jsonb_build_object('reps', 1, 'rpe', 7))),
            jsonb_build_object('name', 'Bench backoff', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Barbell row', 'sets', jsonb_build_array(jsonb_build_object('reps', 6, 'rpe', 7), jsonb_build_object('reps', 6, 'rpe', 7), jsonb_build_object('reps', 6, 'rpe', 8)))
          )),
          jsonb_build_object('day', 2, 'name', 'Deadlift', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Conventional deadlift (top single RPE 7)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 5), jsonb_build_object('reps', 2, 'rpe', 6), jsonb_build_object('reps', 1, 'rpe', 7))),
            jsonb_build_object('name', 'Deadlift backoff', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Pause squat', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Hanging leg raise', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8)))
          )),
          jsonb_build_object('day', 3, 'name', 'Squat + OHP', 'duration', 90, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Back squat (top single RPE 7)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 5), jsonb_build_object('reps', 2, 'rpe', 6), jsonb_build_object('reps', 1, 'rpe', 7))),
            jsonb_build_object('name', 'Squat backoff', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Overhead press', 'sets', jsonb_build_array(jsonb_build_object('reps', 5, 'rpe', 7), jsonb_build_object('reps', 5, 'rpe', 7), jsonb_build_object('reps', 5, 'rpe', 8), jsonb_build_object('reps', 5, 'rpe', 8))),
            jsonb_build_object('name', 'Weighted pull-up', 'sets', jsonb_build_array(jsonb_build_object('reps', 5, 'rpe', 7), jsonb_build_object('reps', 5, 'rpe', 8), jsonb_build_object('reps', 5, 'rpe', 8)))
          )),
          jsonb_build_object('day', 4, 'name', 'Bench + accessories', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Barbell bench press (top single RPE 7)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 5), jsonb_build_object('reps', 2, 'rpe', 6), jsonb_build_object('reps', 1, 'rpe', 7))),
            jsonb_build_object('name', 'Bench backoff', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Chest-supported row', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Triceps pushdown', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8)))
          )),
          jsonb_build_object('day', 5, 'name', 'Squat heavy single', 'duration', 60, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Back squat (top single RPE 8)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 6), jsonb_build_object('reps', 2, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 8))),
            jsonb_build_object('name', 'Front squat', 'sets', jsonb_build_array(jsonb_build_object('reps', 5, 'rpe', 7), jsonb_build_object('reps', 5, 'rpe', 8))),
            jsonb_build_object('name', 'Romanian deadlift', 'sets', jsonb_build_array(jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8)))
          ))
        )),
        -- Weeks 2-12 are templated with theme/milestone; coach fills the
        -- exercise list during the planning call with the client.
        jsonb_build_object('week',  2, 'theme', 'Frequency + load',         'milestone', 'Top singles creep to RPE 8', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  3, 'theme', 'Push to RPE 9',            'milestone', 'Heaviest single of block', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  4, 'theme', 'Deload',                   'milestone', 'Drop loads 15 percent, keep frequency', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  5, 'theme', 'Block 2 - intro',          'milestone', 'Top singles at week-3 weight', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  6, 'theme', 'Block 2 - build',          'milestone', 'Linear PR on top single', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  7, 'theme', 'Block 2 - peak',           'milestone', 'Top single RPE 9 every session', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  8, 'theme', 'Deload + 3RM retest',      'milestone', 'New 3RM PR', 'workouts', '[]'::jsonb),
        jsonb_build_object('week',  9, 'theme', 'Block 3 - intro',          'milestone', 'Add 5 lb to every top single', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 10, 'theme', 'Block 3 - build',          'milestone', 'Top singles at planned 1RM 90 percent', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 11, 'theme', 'Block 3 - peak',           'milestone', 'Last hard session before test', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 12, 'theme', '1RM test week',            'milestone', 'New 1RM PR on at least one lift', 'workouts', '[]'::jsonb)
      )
    );

    -- -------------------------------------------------------------------------
    -- 4. Nuno - Conjugate 8wk
    -- -------------------------------------------------------------------------
    -- Westside-style max-effort / dynamic-effort split. 4 days/week. ME upper,
    -- ME lower, DE upper, DE lower. Rotates main lift each week so the body
    -- can't accommodate. Best for clients chasing peak strength who tolerate
    -- intensity well.
    insert into programs (
      coach_id, name, description, program_type, sessions_per_week,
      time_per_session, equipment, nutrition_approach, non_negotiables,
      version, is_template, status, tags, est_weeks, weeks
    ) values (
      v_nuno_id,
      'Nuno - Conjugate 8wk',
      '8-week conjugate (Westside-style) block. ME / DE split, rotating main lift, accessories targeting weak points. Built for advanced clients who handle high intensity and rotate well.',
      'conjugate',
      4, 75, 'commercial_gym', 'maintenance',
      array['rotate ME lift every 2 weeks', 'DE bar speed > load', 'weak-point accessories every session'],
      'v1', true, 'active', array['conjugate','westside','advanced','8wk'], 8,
      jsonb_build_array(
        jsonb_build_object('week', 1, 'theme', 'ME wave 1 - intro', 'milestone', 'Hit ME single at RPE 8', 'workouts', jsonb_build_array(
          jsonb_build_object('day', 1, 'name', 'ME Lower - box squat', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Box squat (work to ME 1RM)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 6), jsonb_build_object('reps', 2, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 8), jsonb_build_object('reps', 1, 'rpe', 9))),
            jsonb_build_object('name', 'Good morning', 'sets', jsonb_build_array(jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8))),
            jsonb_build_object('name', 'Reverse hyper', 'sets', jsonb_build_array(jsonb_build_object('reps', 12, 'rpe', 8), jsonb_build_object('reps', 12, 'rpe', 8), jsonb_build_object('reps', 12, 'rpe', 8))),
            jsonb_build_object('name', 'Standing ab wheel', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8)))
          )),
          jsonb_build_object('day', 2, 'name', 'ME Upper - floor press', 'duration', 75, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Floor press (work to ME 1RM)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 6), jsonb_build_object('reps', 2, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 8), jsonb_build_object('reps', 1, 'rpe', 9))),
            jsonb_build_object('name', 'Close-grip incline press', 'sets', jsonb_build_array(jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8), jsonb_build_object('reps', 6, 'rpe', 8))),
            jsonb_build_object('name', 'Chest-supported row', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Band pull-apart', 'sets', jsonb_build_array(jsonb_build_object('reps', 20, 'rpe', 8), jsonb_build_object('reps', 20, 'rpe', 8)))
          )),
          jsonb_build_object('day', 3, 'name', 'DE Lower - speed deadlift', 'duration', 60, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Speed deadlift (10 singles, 30s rest, 60 percent + bands)', 'sets', jsonb_build_array(jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7), jsonb_build_object('reps', 1, 'rpe', 7))),
            jsonb_build_object('name', 'Romanian deadlift', 'sets', jsonb_build_array(jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8), jsonb_build_object('reps', 8, 'rpe', 8))),
            jsonb_build_object('name', 'Hip thrust', 'sets', jsonb_build_array(jsonb_build_object('reps', 10, 'rpe', 8), jsonb_build_object('reps', 10, 'rpe', 8)))
          )),
          jsonb_build_object('day', 4, 'name', 'DE Upper - speed bench', 'duration', 60, 'exercises', jsonb_build_array(
            jsonb_build_object('name', 'Speed bench press (9 triples, 60 percent + bands, 30s rest)', 'sets', jsonb_build_array(jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7), jsonb_build_object('reps', 3, 'rpe', 7))),
            jsonb_build_object('name', 'Overhead press', 'sets', jsonb_build_array(jsonb_build_object('reps', 5, 'rpe', 8), jsonb_build_object('reps', 5, 'rpe', 8), jsonb_build_object('reps', 5, 'rpe', 8))),
            jsonb_build_object('name', 'Weighted pull-up', 'sets', jsonb_build_array(jsonb_build_object('reps', 5, 'rpe', 8), jsonb_build_object('reps', 5, 'rpe', 8), jsonb_build_object('reps', 5, 'rpe', 8))),
            jsonb_build_object('name', 'Face pull', 'sets', jsonb_build_array(jsonb_build_object('reps', 15, 'rpe', 8), jsonb_build_object('reps', 15, 'rpe', 8)))
          ))
        )),
        jsonb_build_object('week', 2, 'theme', 'ME wave 1 - peak',     'milestone', 'New ME PR on box squat or floor press', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 3, 'theme', 'ME wave 2 - rotate',   'milestone', 'Swap ME lift (SSB squat, board press)', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 4, 'theme', 'ME wave 2 - peak',     'milestone', 'New ME PR on rotated lift', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 5, 'theme', 'ME wave 3 - rotate',   'milestone', 'Swap again (front squat, close-grip bench)', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 6, 'theme', 'ME wave 3 - peak',     'milestone', 'New ME PR on this rotation', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 7, 'theme', 'Taper down',           'milestone', 'Reduce volume, keep intensity', 'workouts', '[]'::jsonb),
        jsonb_build_object('week', 8, 'theme', 'Competition / test',   'milestone', 'Test or compete - hit a PR on squat / bench / deadlift', 'workouts', '[]'::jsonb)
      )
    );
  end if;

  -- ---------------------------------------------------------------------------
  -- 5. First 4 Weeks - Beginner Ramp (shared starter program)
  -- ---------------------------------------------------------------------------
  -- Goal: get a brand-new client from zero to "I show up 3x/week and I know
  -- the 5 main movements" in 4 weeks. 3-day full body, rep-progression rather
  -- than load-progression. Designed to be assignable to either Jacob's or
  -- Nuno's clients.
  --
  -- We attach this to Jacob if he exists, else Nuno, else skip. (The
  -- assignment endpoint allows any coach to assign a template they own; we
  -- can later flip coach_id to null and add a "shared library" gate.)
  if v_jacob_id is not null or v_nuno_id is not null then
    insert into programs (
      coach_id, name, description, program_type, sessions_per_week,
      time_per_session, equipment, nutrition_approach, non_negotiables,
      version, is_template, status, tags, est_weeks, weeks
    ) values (
      coalesce(v_jacob_id, v_nuno_id),
      'First 4 Weeks - Beginner Ramp',
      '4 weeks of full-body 3x/week. Bodyweight + light barbell. Builds the habit of showing up, locks in form on the 5 main lifts, no failure work. Shared starter program for any new client.',
      'beginner',
      3, 45, 'home_db_or_gym', 'protein_first',
      array['show up 3 days a week, no exceptions', 'no missed reps', 'rest 2 min between sets'],
      'v1', true, 'active', array['beginner','full_body','starter','4wk'], 4,
      $beg$[
        {
          "week": 1,
          "theme": "Show up",
          "milestone": "Complete all 3 sessions, learn the 5 main movements",
          "workouts": [
            {"day": 1, "name": "Full body A", "duration": 40, "exercises": [
              {"name": "Goblet squat", "sets": [{"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 7}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Inverted row (bodyweight)", "sets": [{"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Glute bridge", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 7}]},
              {"name": "Plank (seconds)", "sets": [{"reps": 30, "rpe": 7}, {"reps": 30, "rpe": 7}]}
            ]},
            {"day": 2, "name": "Full body B", "duration": 40, "exercises": [
              {"name": "Romanian deadlift (dumbbells)", "sets": [{"reps": 10, "rpe": 6}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Dumbbell overhead press", "sets": [{"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Lat pulldown (or band pulldown)", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Dead bug (each side)", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]}
            ]},
            {"day": 3, "name": "Full body C", "duration": 40, "exercises": [
              {"name": "Goblet squat", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Push-up (knees if needed)", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Seated row machine", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Standing calf raise", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 7}]},
              {"name": "Bird-dog (each side)", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]}
            ]}
          ]
        },
        {
          "week": 2,
          "theme": "Add a rep",
          "milestone": "Same weights, +2 reps per working set",
          "workouts": [
            {"day": 1, "name": "Full body A", "duration": 40, "exercises": [
              {"name": "Goblet squat", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Inverted row", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Glute bridge", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 7}]},
              {"name": "Plank (seconds)", "sets": [{"reps": 35, "rpe": 7}, {"reps": 35, "rpe": 7}]}
            ]},
            {"day": 2, "name": "Full body B", "duration": 40, "exercises": [
              {"name": "Romanian deadlift", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Dumbbell overhead press", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]},
              {"name": "Dead bug (each side)", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]}
            ]},
            {"day": 3, "name": "Full body C", "duration": 40, "exercises": [
              {"name": "Goblet squat", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}]},
              {"name": "Push-up", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}]},
              {"name": "Seated row machine", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 8}]},
              {"name": "Standing calf raise", "sets": [{"reps": 15, "rpe": 7}, {"reps": 15, "rpe": 7}]},
              {"name": "Bird-dog (each side)", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}]}
            ]}
          ]
        },
        {
          "week": 3,
          "theme": "Add a set",
          "milestone": "Add 1 working set to every compound, same reps",
          "workouts": [
            {"day": 1, "name": "Full body A", "duration": 45, "exercises": [
              {"name": "Goblet squat", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}]},
              {"name": "Dumbbell bench press", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Inverted row", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Glute bridge", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Plank (seconds)", "sets": [{"reps": 40, "rpe": 8}, {"reps": 40, "rpe": 8}]}
            ]},
            {"day": 2, "name": "Full body B", "duration": 45, "exercises": [
              {"name": "Romanian deadlift", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Dumbbell overhead press", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Dead bug (each side)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]}
            ]},
            {"day": 3, "name": "Full body C", "duration": 45, "exercises": [
              {"name": "Goblet squat", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Push-up", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Seated row machine", "sets": [{"reps": 12, "rpe": 7}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Standing calf raise", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}]},
              {"name": "Bird-dog (each side)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]}
            ]}
          ]
        },
        {
          "week": 4,
          "theme": "Move up a weight",
          "milestone": "Upgrade the goblet squat and DB bench by one increment",
          "workouts": [
            {"day": 1, "name": "Full body A", "duration": 45, "exercises": [
              {"name": "Goblet squat (heavier DB)", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Dumbbell bench press (heavier DB)", "sets": [{"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Inverted row", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Hip thrust (intro)", "sets": [{"reps": 10, "rpe": 7}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Plank (seconds)", "sets": [{"reps": 45, "rpe": 8}, {"reps": 45, "rpe": 8}]}
            ]},
            {"day": 2, "name": "Full body B", "duration": 45, "exercises": [
              {"name": "Barbell deadlift (intro, light)", "sets": [{"reps": 8, "rpe": 6}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}, {"reps": 8, "rpe": 7}]},
              {"name": "Dumbbell overhead press", "sets": [{"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}, {"reps": 8, "rpe": 8}]},
              {"name": "Lat pulldown", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Walking lunge (each leg)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]},
              {"name": "Dead bug (each side)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]}
            ]},
            {"day": 3, "name": "Full body C - graduation session", "duration": 45, "exercises": [
              {"name": "Barbell back squat (intro, light)", "sets": [{"reps": 6, "rpe": 6}, {"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 7}]},
              {"name": "Barbell bench press (intro, light)", "sets": [{"reps": 6, "rpe": 6}, {"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 7}, {"reps": 6, "rpe": 7}]},
              {"name": "Seated row machine", "sets": [{"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}, {"reps": 12, "rpe": 8}]},
              {"name": "Standing calf raise", "sets": [{"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}, {"reps": 15, "rpe": 8}]},
              {"name": "Bird-dog (each side)", "sets": [{"reps": 10, "rpe": 8}, {"reps": 10, "rpe": 8}]}
            ]}
          ]
        }
      ]$beg$::jsonb
    );
  end if;
end $$;
