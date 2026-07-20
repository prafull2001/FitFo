-- Ensure daily check-in columns used by mobile /checkin exist.
-- Safe to re-run. Fixes PGRST204 / schema-cache 500s when pulse or daily_steps
-- were never applied on a given environment.

alter table public.coaching_daily_checkins
  add column if not exists daily_steps integer;

alter table public.coaching_daily_checkins
  add column if not exists water_oz smallint;

alter table public.coaching_daily_checkins
  add column if not exists pulse jsonb;

comment on column public.coaching_daily_checkins.pulse is
  'Daily tap-through pulse: {date, questions[], answers{id:1-5}, submitted_at}.';
