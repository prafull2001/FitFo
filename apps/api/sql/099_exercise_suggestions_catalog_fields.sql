-- Structured catalog fields from the public exercise suggestion form.

alter table public.exercise_suggestions
  add column if not exists coarse_group text,
  add column if not exists primary_muscles text[] not null default '{}',
  add column if not exists secondary_muscles text[] not null default '{}',
  add column if not exists default_duration_sec int,
  add column if not exists movement_pattern text,
  add column if not exists primary_muscle_group text;

-- Backfill coarse_group from legacy muscle_groups chips when possible.
update public.exercise_suggestions
set coarse_group = muscle_groups[1]
where coarse_group is null
  and muscle_groups is not null
  and array_length(muscle_groups, 1) > 0
  and muscle_groups[1] in (
    'chest', 'back', 'shoulders', 'arms', 'legs', 'core', 'cardio', 'mobility'
  );

update public.exercise_suggestions
set primary_muscles = muscle_groups
where array_length(primary_muscles, 1) is null
  and muscle_groups is not null
  and array_length(muscle_groups, 1) > 0;
