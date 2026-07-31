-- training_specialties is selected by coaching_public / landing pages but was
-- never added in an earlier migration (code shipped ahead of schema).
-- Safe to re-run.

alter table public.coaching_coach_onboarding
  add column if not exists training_specialties text[] not null default '{}';

comment on column public.coaching_coach_onboarding.training_specialties is
  'Coach-selected specialty tags shown on public landing / webinar pages.';
