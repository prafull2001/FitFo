-- Workout templates seed: 24 global single-session templates.
--
-- All rows are is_global=true, coach_id=null so every coach sees them in the
-- shared library. Each exercises jsonb is a full list of exercises with
-- per-set schemes (reps, rpe, rest_sec, notes).
--
-- Idempotent on name: delete + re-insert the named global rows so re-running
-- the seed always lands the latest exercise data.

do $$
begin
  -- Clean re-run by name for global rows only.
  delete from workout_templates
   where is_global = true
     and name in (
       'Push Day A (Chest Focus)',
       'Push Day B (Shoulder Focus)',
       'Pull Day A (Back Width)',
       'Pull Day B (Back Thickness)',
       'Legs Day A (Squat Focus)',
       'Legs Day B (Hinge Focus)',
       'Upper A (Strength)',
       'Upper B (Hypertrophy)',
       'Lower A (Strength)',
       'Lower B (Hypertrophy)',
       'Full Body A',
       'Full Body B',
       'Conjugate ME Upper',
       'Conjugate ME Lower',
       'Conjugate DE Upper',
       'Conjugate DE Lower',
       'Metcon Conditioning',
       'Hypertrophy Accessory Pump',
       'Mobility / Movement Prep',
       'Beginner Full Body A',
       'Beginner Full Body B',
       'Postpartum Return (Week 1-4)',
       'Postpartum Return (Week 5-8)',
       'Heavy Intensity Day'
     );

  -- 1. Push Day A (Chest Focus)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Push Day A (Chest Focus)', 'push', 65, array['hypertrophy','intermediate','chest'],
   'Chest-emphasis push session. Bench heavy then incline + dips for volume, finish with lateral raise + pushdown.',
   '[
     {"exercise_name":"Barbell Bench Press","notes":"Tuck elbows ~45 deg, pause on chest week 1-2.","sets":[
       {"reps":"6-8","rpe":7,"rest_sec":180,"notes":"Work set 1"},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":"Top set"},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":"Match weight"}
     ]},
     {"exercise_name":"Incline Dumbbell Press","notes":"30 deg bench, full stretch at bottom.","sets":[
       {"reps":"8-10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8-10","rpe":9,"rest_sec":120,"notes":"Top set"}
     ]},
     {"exercise_name":"Dips","notes":"Add weight if BW > 12 reps.","sets":[
       {"reps":"AMRAP","rpe":9,"rest_sec":120,"notes":"Leave 1 in tank"},
       {"reps":"AMRAP","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"AMRAP","rpe":10,"rest_sec":120,"notes":"To failure"}
     ]},
     {"exercise_name":"Cable Lateral Raise","notes":"Slow eccentric, drive elbow up.","sets":[
       {"reps":"12-15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":75,"notes":"Drop set last set"}
     ]},
     {"exercise_name":"Tricep Rope Pushdown","notes":"Spread rope at bottom.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":75,"notes":""}
     ]}
   ]'::jsonb);

  -- 2. Push Day B (Shoulder Focus)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Push Day B (Shoulder Focus)', 'push', 65, array['hypertrophy','intermediate','shoulders'],
   'Shoulder-emphasis push. OHP heavy, then incline for upper chest, finish with delt + tricep accessories.',
   '[
     {"exercise_name":"Standing Overhead Press","notes":"Tight glutes, ribs down, full ROM.","sets":[
       {"reps":"5-7","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":9,"rest_sec":180,"notes":"Top set"}
     ]},
     {"exercise_name":"Incline Barbell Press","notes":"30-45 deg incline.","sets":[
       {"reps":"8-10","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Dumbbell Lateral Raise","notes":"Lead with elbows, slight forward lean.","sets":[
       {"reps":"12-15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Rear Delt Cable Fly","notes":"Slight elbow bend, squeeze rear delts.","sets":[
       {"reps":"12-15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Overhead Tricep Extension","notes":"Full stretch at bottom.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":75,"notes":""}
     ]}
   ]'::jsonb);

  -- 3. Pull Day A (Back Width)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Pull Day A (Back Width)', 'pull', 60, array['hypertrophy','intermediate','back','lats'],
   'Width-focused back day. Lat-dominant movements (pull-up, pulldown), then row + face pull + curl.',
   '[
     {"exercise_name":"Pull-Up","notes":"Add weight if BW > 10 reps. Full hang each rep.","sets":[
       {"reps":"AMRAP","rpe":8,"rest_sec":180,"notes":"Leave 2 in tank"},
       {"reps":"AMRAP","rpe":9,"rest_sec":180,"notes":""},
       {"reps":"AMRAP","rpe":9,"rest_sec":180,"notes":""},
       {"reps":"AMRAP","rpe":10,"rest_sec":180,"notes":"To failure"}
     ]},
     {"exercise_name":"Lat Pulldown","notes":"Wide grip, pull to upper chest.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Seated Cable Row","notes":"Neutral grip, pull to belly.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Face Pull","notes":"High elbows, external rotation at end.","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Barbell Curl","notes":"Strict, no swing.","sets":[
       {"reps":"10","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":75,"notes":""}
     ]}
   ]'::jsonb);

  -- 4. Pull Day B (Back Thickness)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Pull Day B (Back Thickness)', 'pull', 70, array['hypertrophy','intermediate','back','deadlift'],
   'Thickness-focused back day. Heavy deadlift, barbell row, chest-supported row, plus shrug + curl finishers.',
   '[
     {"exercise_name":"Deadlift","notes":"Conventional. Pause 1s at floor.","sets":[
       {"reps":"4-6","rpe":7,"rest_sec":240,"notes":""},
       {"reps":"4-6","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"4-6","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"4-6","rpe":9,"rest_sec":240,"notes":"Top set"}
     ]},
     {"exercise_name":"Barbell Row","notes":"Pendlay or strict, torso 45 deg.","sets":[
       {"reps":"6-8","rpe":7,"rest_sec":150,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"6-8","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Chest-Supported Row","notes":"Eliminate momentum, pure back work.","sets":[
       {"reps":"10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Dumbbell Shrug","notes":"Pause 1s at top.","sets":[
       {"reps":"10","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Hammer Curl","notes":"Neutral grip, control eccentric.","sets":[
       {"reps":"12","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 5. Legs Day A (Squat Focus)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Legs Day A (Squat Focus)', 'legs', 70, array['hypertrophy','intermediate','quads'],
   'Quad-dominant leg day. Back squat heavy then RDL, leg press, leg curl, calves.',
   '[
     {"exercise_name":"Back Squat","notes":"High bar, full depth. Pause 1s in hole.","sets":[
       {"reps":"5-7","rpe":7,"rest_sec":210,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":210,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":210,"notes":""},
       {"reps":"5-7","rpe":9,"rest_sec":210,"notes":"Top set"}
     ]},
     {"exercise_name":"Romanian Deadlift","notes":"Hinge at hips, mild knee bend.","sets":[
       {"reps":"8-10","rpe":7,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Leg Press","notes":"Feet mid-platform, full ROM.","sets":[
       {"reps":"12-15","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Seated Leg Curl","notes":"Pause 1s at peak contraction.","sets":[
       {"reps":"12","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Standing Calf Raise","notes":"Full stretch at bottom, pause 1s top.","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 6. Legs Day B (Hinge Focus)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Legs Day B (Hinge Focus)', 'legs', 70, array['hypertrophy','intermediate','posterior','glutes'],
   'Posterior-chain leg day. Deadlift heavy then front squat, lunges, leg extension, seated calf.',
   '[
     {"exercise_name":"Deadlift","notes":"Conventional. Reset each rep.","sets":[
       {"reps":"4-6","rpe":7,"rest_sec":240,"notes":""},
       {"reps":"4-6","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"4-6","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"4-6","rpe":9,"rest_sec":240,"notes":""}
     ]},
     {"exercise_name":"Front Squat","notes":"Elbows high, upright torso.","sets":[
       {"reps":"6-8","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Walking Lunge","notes":"Long stride, knee tracks over toes.","sets":[
       {"reps":"10","rpe":8,"rest_sec":120,"notes":"Per leg"},
       {"reps":"10","rpe":8,"rest_sec":120,"notes":"Per leg"},
       {"reps":"10","rpe":9,"rest_sec":120,"notes":"Per leg"}
     ]},
     {"exercise_name":"Leg Extension","notes":"Pause 1s at top.","sets":[
       {"reps":"15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Seated Calf Raise","notes":"Full ROM, 2s hold at top.","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 7. Upper A (Strength)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Upper A (Strength)', 'upper', 75, array['strength','intermediate','advanced'],
   'Strength-focused upper. Bench heavy 5x3-5, OHP 4x5-7, weighted pull-up and barbell row for thickness.',
   '[
     {"exercise_name":"Barbell Bench Press","notes":"Touch chest, pause 1s set 1.","sets":[
       {"reps":"3-5","rpe":7,"rest_sec":210,"notes":""},
       {"reps":"3-5","rpe":8,"rest_sec":210,"notes":""},
       {"reps":"3-5","rpe":8,"rest_sec":210,"notes":""},
       {"reps":"3-5","rpe":9,"rest_sec":210,"notes":""},
       {"reps":"3-5","rpe":9,"rest_sec":210,"notes":"Top set"}
     ]},
     {"exercise_name":"Standing Overhead Press","notes":"Full lockout.","sets":[
       {"reps":"5-7","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Weighted Pull-Up","notes":"Belt weight, full hang.","sets":[
       {"reps":"5-7","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Barbell Row","notes":"Strict, 45 deg torso.","sets":[
       {"reps":"6-8","rpe":7,"rest_sec":150,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"6-8","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Tricep Rope Pushdown","notes":"Optional accessory.","sets":[
       {"reps":"12","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Dumbbell Curl","notes":"Optional accessory.","sets":[
       {"reps":"12","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 8. Upper B (Hypertrophy)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Upper B (Hypertrophy)', 'upper', 70, array['hypertrophy','intermediate'],
   'Volume-focused upper. Incline DB, weighted dip, pulldown, cable row, then lateral raise + curl + tricep.',
   '[
     {"exercise_name":"Incline Dumbbell Press","notes":"30 deg, full stretch.","sets":[
       {"reps":"8-10","rpe":7,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"8-10","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Weighted Dip","notes":"Lean forward for chest emphasis.","sets":[
       {"reps":"8-10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8-10","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Lat Pulldown","notes":"Wide grip.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Cable Row","notes":"Neutral grip.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Cable Lateral Raise","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Incline Dumbbell Curl","notes":"Stretch at bottom.","sets":[
       {"reps":"12","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Cable Tricep Kickback","notes":"","sets":[
       {"reps":"12","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 9. Lower A (Strength)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Lower A (Strength)', 'lower', 75, array['strength','intermediate','advanced'],
   'Strength-focused lower. Back squat 5x3-5, RDL 4x5-7, then leg press + hamstring + calves.',
   '[
     {"exercise_name":"Back Squat","notes":"High bar, full depth.","sets":[
       {"reps":"3-5","rpe":7,"rest_sec":240,"notes":""},
       {"reps":"3-5","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"3-5","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"3-5","rpe":9,"rest_sec":240,"notes":""},
       {"reps":"3-5","rpe":9,"rest_sec":240,"notes":"Top set"}
     ]},
     {"exercise_name":"Romanian Deadlift","notes":"Hinge, controlled eccentric.","sets":[
       {"reps":"5-7","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5-7","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Leg Press","notes":"","sets":[
       {"reps":"10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Lying Hamstring Curl","notes":"","sets":[
       {"reps":"12","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Standing Calf Raise","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 10. Lower B (Hypertrophy)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Lower B (Hypertrophy)', 'lower', 70, array['hypertrophy','intermediate','quads'],
   'Volume-focused lower. Front squat, leg press, lunges, leg extension, seated calf.',
   '[
     {"exercise_name":"Front Squat","notes":"Elbows high, upright.","sets":[
       {"reps":"6-8","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"6-8","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"6-8","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Leg Press","notes":"Feet mid-platform.","sets":[
       {"reps":"12-15","rpe":7,"rest_sec":150,"notes":""},
       {"reps":"12-15","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"12-15","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"12-15","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Walking Lunge","notes":"","sets":[
       {"reps":"10","rpe":8,"rest_sec":120,"notes":"Per leg"},
       {"reps":"10","rpe":8,"rest_sec":120,"notes":"Per leg"},
       {"reps":"10","rpe":9,"rest_sec":120,"notes":"Per leg"}
     ]},
     {"exercise_name":"Leg Extension","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":75,"notes":"Drop set"}
     ]},
     {"exercise_name":"Seated Calf Raise","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 11. Full Body A
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Full Body A', 'full_body', 55, array['full_body','beginner','intermediate','time_efficient'],
   'Classic 5x5 full body. Squat, bench, row, then push-up AMRAP and plank finisher.',
   '[
     {"exercise_name":"Back Squat","notes":"","sets":[
       {"reps":"5","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Barbell Bench Press","notes":"","sets":[
       {"reps":"5","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Barbell Row","notes":"","sets":[
       {"reps":"5","rpe":7,"rest_sec":150,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"5","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Push-Up","notes":"","sets":[
       {"reps":"AMRAP","rpe":9,"rest_sec":90,"notes":"To near-failure"}
     ]},
     {"exercise_name":"Plank","notes":"","sets":[
       {"reps":"60","rpe":8,"rest_sec":60,"notes":"Seconds"},
       {"reps":"60","rpe":8,"rest_sec":60,"notes":"Seconds"}
     ]}
   ]'::jsonb);

  -- 12. Full Body B
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Full Body B', 'full_body', 60, array['full_body','intermediate','time_efficient'],
   'Hinge-led full body. Deadlift, OHP, pull-up + dip AMRAP, ab wheel finisher.',
   '[
     {"exercise_name":"Deadlift","notes":"","sets":[
       {"reps":"4","rpe":7,"rest_sec":240,"notes":""},
       {"reps":"4","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"4","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"4","rpe":9,"rest_sec":240,"notes":""}
     ]},
     {"exercise_name":"Standing Overhead Press","notes":"","sets":[
       {"reps":"6","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"6","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"6","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"6","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Pull-Up","notes":"","sets":[
       {"reps":"AMRAP","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"AMRAP","rpe":10,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Dip","notes":"","sets":[
       {"reps":"AMRAP","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"AMRAP","rpe":10,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Ab Wheel Rollout","notes":"","sets":[
       {"reps":"10","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 13. Conjugate ME Upper
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Conjugate ME Upper', 'conjugate', 75, array['conjugate','strength','advanced','max_effort'],
   'Max effort upper. Work up to a heavy 1-3 rep on a bench variation, then accessory volume for triceps and back.',
   '[
     {"exercise_name":"Floor Press","notes":"Pause 1s on floor each rep. Work up to 1-3 RM.","sets":[
       {"reps":"3","rpe":7,"rest_sec":210,"notes":"Working up"},
       {"reps":"2","rpe":8,"rest_sec":210,"notes":"Working up"},
       {"reps":"1","rpe":9,"rest_sec":240,"notes":""},
       {"reps":"1","rpe":9,"rest_sec":240,"notes":""},
       {"reps":"1","rpe":10,"rest_sec":240,"notes":"Top single"}
     ]},
     {"exercise_name":"2-Board Press","notes":"Supplemental movement, 3-5 reps.","sets":[
       {"reps":"5","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"3","rpe":9,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Weighted Pull-Up","notes":"","sets":[
       {"reps":"5","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"5","rpe":8,"rest_sec":150,"notes":""},
       {"reps":"5","rpe":9,"rest_sec":150,"notes":""}
     ]},
     {"exercise_name":"Dip","notes":"BW or weighted.","sets":[
       {"reps":"10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Tricep Rope Pushdown","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 14. Conjugate ME Lower
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Conjugate ME Lower', 'conjugate', 80, array['conjugate','strength','advanced','max_effort'],
   'Max effort lower. Work up to a heavy 1-3 on a squat or deadlift variation, then good morning, glute ham, ab.',
   '[
     {"exercise_name":"Box Squat","notes":"Sit back to box, pause, drive up. Work up to 1-3 RM.","sets":[
       {"reps":"3","rpe":7,"rest_sec":240,"notes":""},
       {"reps":"2","rpe":8,"rest_sec":240,"notes":""},
       {"reps":"1","rpe":9,"rest_sec":270,"notes":""},
       {"reps":"1","rpe":9,"rest_sec":270,"notes":""},
       {"reps":"1","rpe":10,"rest_sec":270,"notes":"Top single"}
     ]},
     {"exercise_name":"Good Morning","notes":"Hinge, slight knee bend.","sets":[
       {"reps":"8","rpe":7,"rest_sec":180,"notes":""},
       {"reps":"8","rpe":8,"rest_sec":180,"notes":""},
       {"reps":"8","rpe":8,"rest_sec":180,"notes":""}
     ]},
     {"exercise_name":"Glute Ham Raise","notes":"","sets":[
       {"reps":"8","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8","rpe":9,"rest_sec":120,"notes":""},
       {"reps":"8","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Standing Ab Wheel","notes":"Or weighted decline sit-up.","sets":[
       {"reps":"10","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":75,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":75,"notes":""}
     ]}
   ]'::jsonb);

  -- 15. Conjugate DE Upper
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Conjugate DE Upper', 'conjugate', 60, array['conjugate','strength','advanced','dynamic_effort','speed'],
   'Dynamic effort upper. Speed bench 9x3 at ~50% with bands or chains, then accessory volume.',
   '[
     {"exercise_name":"Speed Bench Press","notes":"~50% 1RM. 9 sets of 3, 60s rest. Bands or chains optional.","sets":[
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 1 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 1 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 1 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 2 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 2 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 2 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 3 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 3 grip"},
       {"reps":"3","rpe":6,"rest_sec":60,"notes":"Wave 3 grip"}
     ]},
     {"exercise_name":"Dumbbell Row","notes":"Accessory volume.","sets":[
       {"reps":"10","rpe":8,"rest_sec":90,"notes":""},
       {"reps":"10","rpe":8,"rest_sec":90,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":90,"notes":""},
       {"reps":"10","rpe":9,"rest_sec":90,"notes":""}
     ]},
     {"exercise_name":"Dumbbell Lateral Raise","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Tricep Rope Pushdown","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Face Pull","notes":"","sets":[
       {"reps":"15","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"15","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 16. Conjugate DE Lower
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Conjugate DE Lower', 'conjugate', 65, array['conjugate','strength','advanced','dynamic_effort','speed'],
   'Dynamic effort lower. Speed squat 10x2 at ~55% with bands, then accessory volume.',
   '[
     {"exercise_name":"Speed Box Squat","notes":"~55% 1RM. 10 sets of 2, 45-60s rest. Explosive concentric.","sets":[
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 1 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 1 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 1 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 1 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 2 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 2 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 2 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 3 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 3 stance"},
       {"reps":"2","rpe":6,"rest_sec":60,"notes":"Wave 3 stance"}
     ]},
     {"exercise_name":"Speed Deadlift","notes":"~60% 1RM, 6 singles.","sets":[
       {"reps":"1","rpe":7,"rest_sec":60,"notes":""},
       {"reps":"1","rpe":7,"rest_sec":60,"notes":""},
       {"reps":"1","rpe":7,"rest_sec":60,"notes":""},
       {"reps":"1","rpe":7,"rest_sec":60,"notes":""},
       {"reps":"1","rpe":7,"rest_sec":60,"notes":""},
       {"reps":"1","rpe":7,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Reverse Hyper","notes":"Accessory volume.","sets":[
       {"reps":"12","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12","rpe":8,"rest_sec":75,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Hanging Leg Raise","notes":"","sets":[
       {"reps":"12","rpe":8,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""},
       {"reps":"12","rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 17. Metcon Conditioning
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Metcon Conditioning', 'metcon', 30, array['metcon','conditioning','cardio'],
   '5 rounds for time. KB swing, push-up, row, air squat. Scale row to 100m or sub 10 cal bike.',
   '[
     {"exercise_name":"Kettlebell Swing","notes":"Russian or American. 5 rounds.","sets":[
       {"reps":10,"rpe":8,"rest_sec":0,"notes":"Round 1"},
       {"reps":10,"rpe":8,"rest_sec":0,"notes":"Round 2"},
       {"reps":10,"rpe":9,"rest_sec":0,"notes":"Round 3"},
       {"reps":10,"rpe":9,"rest_sec":0,"notes":"Round 4"},
       {"reps":10,"rpe":9,"rest_sec":0,"notes":"Round 5"}
     ]},
     {"exercise_name":"Push-Up","notes":"Standard.","sets":[
       {"reps":10,"rpe":8,"rest_sec":0,"notes":"Round 1"},
       {"reps":10,"rpe":8,"rest_sec":0,"notes":"Round 2"},
       {"reps":10,"rpe":9,"rest_sec":0,"notes":"Round 3"},
       {"reps":10,"rpe":9,"rest_sec":0,"notes":"Round 4"},
       {"reps":10,"rpe":10,"rest_sec":0,"notes":"Round 5"}
     ]},
     {"exercise_name":"Row 200m","notes":"Erg or sub 10 cal bike.","sets":[
       {"reps":1,"rpe":8,"rest_sec":0,"notes":"Round 1"},
       {"reps":1,"rpe":8,"rest_sec":0,"notes":"Round 2"},
       {"reps":1,"rpe":9,"rest_sec":0,"notes":"Round 3"},
       {"reps":1,"rpe":9,"rest_sec":0,"notes":"Round 4"},
       {"reps":1,"rpe":10,"rest_sec":0,"notes":"Round 5"}
     ]},
     {"exercise_name":"Air Squat","notes":"Full depth.","sets":[
       {"reps":10,"rpe":7,"rest_sec":60,"notes":"Round 1, rest after"},
       {"reps":10,"rpe":7,"rest_sec":60,"notes":"Round 2, rest after"},
       {"reps":10,"rpe":8,"rest_sec":60,"notes":"Round 3, rest after"},
       {"reps":10,"rpe":8,"rest_sec":60,"notes":"Round 4, rest after"},
       {"reps":10,"rpe":9,"rest_sec":0,"notes":"Round 5 finish"}
     ]}
   ]'::jsonb);

  -- 18. Hypertrophy Accessory Pump
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Hypertrophy Accessory Pump', 'accessory', 40, array['hypertrophy','accessory','arms','pump'],
   'High-volume isolation finisher. Side delts, biceps, triceps, calves, ab. Drop in as a 5th or 6th session.',
   '[
     {"exercise_name":"Dumbbell Lateral Raise","notes":"","sets":[
       {"reps":15,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":9,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":9,"rest_sec":60,"notes":"Drop set"}
     ]},
     {"exercise_name":"Incline Dumbbell Curl","notes":"","sets":[
       {"reps":12,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":9,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Overhead Tricep Extension","notes":"","sets":[
       {"reps":12,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":9,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Standing Calf Raise","notes":"","sets":[
       {"reps":20,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":20,"rpe":9,"rest_sec":60,"notes":""},
       {"reps":20,"rpe":9,"rest_sec":60,"notes":""},
       {"reps":20,"rpe":9,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Cable Crunch","notes":"Round upper back, full contraction.","sets":[
       {"reps":15,"rpe":8,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":9,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":9,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 19. Mobility / Movement Prep
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Mobility / Movement Prep', 'mobility', 30, array['mobility','recovery','beginner','prehab'],
   'Hip + thoracic + core stability flow. Use as standalone recovery day or warm-up for a heavy lower session.',
   '[
     {"exercise_name":"90/90 Hip Switch","notes":"Sit tall, alternate sides.","sets":[
       {"reps":10,"rpe":4,"rest_sec":30,"notes":"Per side"},
       {"reps":10,"rpe":4,"rest_sec":30,"notes":"Per side"}
     ]},
     {"exercise_name":"Couch Stretch","notes":"Square hips, tuck pelvis.","sets":[
       {"reps":1,"rpe":4,"rest_sec":30,"notes":"60s per leg"},
       {"reps":1,"rpe":4,"rest_sec":30,"notes":"60s per leg"}
     ]},
     {"exercise_name":"Thoracic Rotation","notes":"Quadruped open-book.","sets":[
       {"reps":10,"rpe":4,"rest_sec":30,"notes":"Per side"},
       {"reps":10,"rpe":4,"rest_sec":30,"notes":"Per side"}
     ]},
     {"exercise_name":"Pallof Press","notes":"Anti-rotation, ribs down.","sets":[
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":7,"rest_sec":45,"notes":"Per side"}
     ]},
     {"exercise_name":"Dead Bug","notes":"Ribs pinned to floor.","sets":[
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":7,"rest_sec":45,"notes":"Per side"}
     ]},
     {"exercise_name":"Hip Airplane","notes":"Balance on one leg, hinge open.","sets":[
       {"reps":8,"rpe":6,"rest_sec":45,"notes":"Per leg"},
       {"reps":8,"rpe":6,"rest_sec":45,"notes":"Per leg"},
       {"reps":8,"rpe":7,"rest_sec":45,"notes":"Per leg"}
     ]}
   ]'::jsonb);

  -- 20. Beginner Full Body A
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Beginner Full Body A', 'full_body', 45, array['beginner','full_body','foundations'],
   'First-month beginner template. Goblet squat, push-up, DB row, plank, glute bridge. Build tolerance to volume.',
   '[
     {"exercise_name":"Goblet Squat","notes":"Hold DB at chest, elbows down.","sets":[
       {"reps":10,"rpe":6,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""}
     ]},
     {"exercise_name":"Push-Up","notes":"Knees if needed.","sets":[
       {"reps":8,"rpe":7,"rest_sec":75,"notes":""},
       {"reps":8,"rpe":7,"rest_sec":75,"notes":""},
       {"reps":8,"rpe":8,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Dumbbell Row","notes":"Single arm, brace on bench.","sets":[
       {"reps":10,"rpe":7,"rest_sec":75,"notes":"Per arm"},
       {"reps":10,"rpe":7,"rest_sec":75,"notes":"Per arm"},
       {"reps":10,"rpe":8,"rest_sec":75,"notes":"Per arm"}
     ]},
     {"exercise_name":"Plank","notes":"Hold 30s.","sets":[
       {"reps":30,"rpe":7,"rest_sec":45,"notes":"Seconds"},
       {"reps":30,"rpe":7,"rest_sec":45,"notes":"Seconds"},
       {"reps":30,"rpe":8,"rest_sec":45,"notes":"Seconds"}
     ]},
     {"exercise_name":"Glute Bridge","notes":"Squeeze glutes at top, pause 1s.","sets":[
       {"reps":15,"rpe":6,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":7,"rest_sec":60,"notes":""},
       {"reps":15,"rpe":7,"rest_sec":60,"notes":""}
     ]}
   ]'::jsonb);

  -- 21. Beginner Full Body B
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Beginner Full Body B', 'full_body', 45, array['beginner','full_body','foundations'],
   'Beginner B-day. DB RDL, DB press, lat pulldown, side plank, dead bug. Pairs with Beginner A on alternating days.',
   '[
     {"exercise_name":"Dumbbell Romanian Deadlift","notes":"Hinge, soft knees, neutral spine.","sets":[
       {"reps":10,"rpe":6,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""}
     ]},
     {"exercise_name":"Dumbbell Bench Press","notes":"Flat bench, neutral wrists.","sets":[
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":8,"rest_sec":90,"notes":""}
     ]},
     {"exercise_name":"Lat Pulldown","notes":"Wide grip, pull to chest.","sets":[
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":90,"notes":""},
       {"reps":10,"rpe":8,"rest_sec":90,"notes":""}
     ]},
     {"exercise_name":"Side Plank","notes":"Hips stacked.","sets":[
       {"reps":20,"rpe":7,"rest_sec":45,"notes":"Seconds per side"},
       {"reps":20,"rpe":7,"rest_sec":45,"notes":"Seconds per side"},
       {"reps":20,"rpe":8,"rest_sec":45,"notes":"Seconds per side"}
     ]},
     {"exercise_name":"Dead Bug","notes":"","sets":[
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":7,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":7,"rest_sec":45,"notes":"Per side"}
     ]}
   ]'::jsonb);

  -- 22. Postpartum Return (Week 1-4)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Postpartum Return (Week 1-4)', 'mobility', 30, array['postpartum','beginner','return_to_train','core'],
   'Postpartum weeks 1-4. Pelvic floor + deep core re-engagement. Bridges, bird dogs, modified squats, wall push-ups, dead bugs. Always clear with provider first.',
   '[
     {"exercise_name":"Glute Bridge","notes":"Exhale on the way up, engage deep core.","sets":[
       {"reps":12,"rpe":5,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":5,"rest_sec":60,"notes":""},
       {"reps":12,"rpe":6,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Bird Dog","notes":"Slow + controlled, neutral spine.","sets":[
       {"reps":10,"rpe":5,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":5,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"}
     ]},
     {"exercise_name":"Modified Bodyweight Squat","notes":"Box or chair support if needed.","sets":[
       {"reps":10,"rpe":5,"rest_sec":60,"notes":""},
       {"reps":10,"rpe":6,"rest_sec":60,"notes":""},
       {"reps":10,"rpe":6,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Wall Push-Up","notes":"Stand 2 feet from wall, full ROM.","sets":[
       {"reps":10,"rpe":5,"rest_sec":60,"notes":""},
       {"reps":10,"rpe":5,"rest_sec":60,"notes":""},
       {"reps":10,"rpe":6,"rest_sec":60,"notes":""}
     ]},
     {"exercise_name":"Dead Bug","notes":"Ribs pinned, exhale on extension.","sets":[
       {"reps":10,"rpe":5,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":5,"rest_sec":45,"notes":"Per side"},
       {"reps":10,"rpe":6,"rest_sec":45,"notes":"Per side"}
     ]}
   ]'::jsonb);

  -- 23. Postpartum Return (Week 5-8)
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Postpartum Return (Week 5-8)', 'full_body', 40, array['postpartum','beginner','return_to_train','full_body'],
   'Postpartum weeks 5-8. Load-tolerance ramp. Goblet squat, incline push-up, cable row, plank, hip thrust.',
   '[
     {"exercise_name":"Goblet Squat","notes":"Light DB, full depth if comfortable.","sets":[
       {"reps":10,"rpe":6,"rest_sec":75,"notes":""},
       {"reps":10,"rpe":6,"rest_sec":75,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Incline Push-Up","notes":"Hands on bench, full ROM.","sets":[
       {"reps":10,"rpe":6,"rest_sec":75,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":75,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Cable Row","notes":"Neutral grip, brace core.","sets":[
       {"reps":10,"rpe":6,"rest_sec":75,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":75,"notes":""},
       {"reps":10,"rpe":7,"rest_sec":75,"notes":""}
     ]},
     {"exercise_name":"Plank","notes":"Maintain neutral spine. Stop if any coning.","sets":[
       {"reps":30,"rpe":7,"rest_sec":45,"notes":"Seconds"},
       {"reps":30,"rpe":7,"rest_sec":45,"notes":"Seconds"},
       {"reps":30,"rpe":8,"rest_sec":45,"notes":"Seconds"}
     ]},
     {"exercise_name":"Hip Thrust","notes":"Bench support, light bar.","sets":[
       {"reps":12,"rpe":6,"rest_sec":75,"notes":""},
       {"reps":12,"rpe":7,"rest_sec":75,"notes":""},
       {"reps":12,"rpe":7,"rest_sec":75,"notes":""}
     ]}
   ]'::jsonb);

  -- 24. Heavy Intensity Day
  insert into workout_templates (is_global, coach_id, name, category, est_duration_min, tags, notes, exercises) values
  (true, null, 'Heavy Intensity Day', 'strength', 60, array['strength','intermediate','advanced','peaking'],
   'One main lift at 85%+ for 5x3, optional 2 accessories. Use during peaking blocks or to test top-end strength.',
   '[
     {"exercise_name":"Main Lift (Squat, Bench, or Deadlift)","notes":"Choose lift. Work up to 85%+ then 5x3.","sets":[
       {"reps":3,"rpe":7,"rest_sec":210,"notes":"Working set 1"},
       {"reps":3,"rpe":8,"rest_sec":240,"notes":"Working set 2"},
       {"reps":3,"rpe":9,"rest_sec":270,"notes":"Working set 3"},
       {"reps":3,"rpe":9,"rest_sec":270,"notes":"Working set 4"},
       {"reps":3,"rpe":9,"rest_sec":270,"notes":"Top set"}
     ]},
     {"exercise_name":"Accessory 1 (Coach Choice)","notes":"Pick a related accessory. 3x8-10.","sets":[
       {"reps":"8-10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8-10","rpe":8,"rest_sec":120,"notes":""},
       {"reps":"8-10","rpe":9,"rest_sec":120,"notes":""}
     ]},
     {"exercise_name":"Accessory 2 (Coach Choice)","notes":"Pick an antagonist or core. 3x10-12.","sets":[
       {"reps":"10-12","rpe":8,"rest_sec":90,"notes":""},
       {"reps":"10-12","rpe":8,"rest_sec":90,"notes":""},
       {"reps":"10-12","rpe":9,"rest_sec":90,"notes":""}
     ]}
   ]'::jsonb);

  raise notice 'workout_templates_seed: inserted 24 global templates';
end $$;
