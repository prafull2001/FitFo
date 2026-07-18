-- Optional daily pulse questions for coaching clients.
-- Extends coaching_daily_checkins (light daily log, distinct from weekly hub check-ins).

alter table public.coaching_daily_checkins
  add column if not exists hunger int
    check (hunger is null or hunger between 1 and 5),
  add column if not exists workout_hardness int
    check (workout_hardness is null or workout_hardness between 1 and 5),
  add column if not exists bored text
    check (bored is null or bored in ('yes', 'a_bit', 'no'));

comment on column public.coaching_daily_checkins.hunger is
  'Optional daily hunger (1–5).';
comment on column public.coaching_daily_checkins.workout_hardness is
  'Optional how hard today’s workout felt (1–5).';
comment on column public.coaching_daily_checkins.bored is
  'Optional: are you getting bored? yes | a_bit | no.';
