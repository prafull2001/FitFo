-- General daily check-in for every user (not just coaching clients).
-- Coaching members keep coaching_daily_checkins (reports to their coach); this
-- profile-keyed table holds the lightweight self-tracked daily log for everyone
-- else: weight, steps, sleep, hunger, soreness. One row per (profile, date).
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.daily_checkins (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references public.profiles(id) on delete cascade,
  date          date not null,
  weight        numeric,
  daily_steps   integer,
  sleep_hours   numeric,
  hunger        smallint check (hunger is null or hunger between 1 and 5),
  soreness      smallint check (soreness is null or soreness between 1 and 5),
  submitted_at  timestamptz not null default now(),
  unique (profile_id, date)
);

create index if not exists idx_daily_checkins_profile
  on public.daily_checkins (profile_id, date desc);

-- Service role (edge functions / API) bypasses RLS; anon has no policy = no access.
alter table public.daily_checkins enable row level security;
