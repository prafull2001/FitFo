-- Challenges can now target a SET of exercises (or none = any/all), not just one.
-- exercise_pr  : progress = best logged weight across any listed exercise
--                (empty list = best across ANY lift).
-- total_volume : progress = summed volume across listed exercises
--                (empty list = ALL logged volume).
-- Idempotent. The old single `target_exercise_name` column stays for any rows
-- created before this migration; the engine falls back to it when the new list
-- is empty.

alter table public.challenges
  add column if not exists target_exercises jsonb not null default '[]'::jsonb;
