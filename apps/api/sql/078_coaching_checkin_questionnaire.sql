-- Weekly check-in questionnaire for rolling program generation.
-- Safe to re-run.

alter table public.coaching_checkins
  add column if not exists questionnaire jsonb not null default '{}'::jsonb;

comment on column public.coaching_checkins.questionnaire is
  'Structured weekly feedback (adherence, pain, fatigue, exercise notes) fed into next-week plan generation.';
