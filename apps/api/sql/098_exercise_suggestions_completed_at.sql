-- Track when an admin marked a suggestion complete (added to catalog workflow).
-- The added-workouts admin list keeps the 20 most recent by completed_at.

alter table public.exercise_suggestions
  add column if not exists completed_at timestamptz;

-- Backfill rows already marked added before this column existed.
update public.exercise_suggestions
set completed_at = created_at
where status = 'added'
  and completed_at is null;

create index if not exists exercise_suggestions_added_completed_idx
  on public.exercise_suggestions (completed_at desc)
  where status = 'added';
