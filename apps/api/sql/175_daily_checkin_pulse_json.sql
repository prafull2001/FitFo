-- Daily pulse answers as JSON (rotating workout / nutrition / cardio / overall).

alter table public.coaching_daily_checkins
  add column if not exists pulse jsonb;

comment on column public.coaching_daily_checkins.pulse is
  'Daily tap-through pulse: {date, questions[], answers{id:1-5}, submitted_at}.';
