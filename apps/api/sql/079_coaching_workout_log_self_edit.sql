-- Self-edit audit trail for coaching_workout_logs. Clients can correct their
-- own logged weight/reps (e.g. a typo'd 495lb squat that should read 395lb)
-- without coach intervention. The original_* columns preserve the pre-edit
-- value so the coach dashboard can still show what changed and when.
alter table public.coaching_workout_logs
  add column if not exists original_weight_lbs numeric(6,2) null,
  add column if not exists original_reps int null,
  add column if not exists edited_at timestamptz null;
