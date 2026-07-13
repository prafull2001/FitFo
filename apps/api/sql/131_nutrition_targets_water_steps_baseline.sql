-- Everyone gets the same hydration + activity baseline: 1 gallon of water
-- (128 oz) and 10k steps per day. New targets are assigned these values in
-- coaching_nutrition_service._compute_targets; this backfills existing rows so
-- the assignment applies to every current client too.

update public.coaching_nutrition_targets
set
    water_oz = 128,
    steps = 10000,
    updated_at = now()
where water_oz is distinct from 128
   or steps is distinct from 10000;
