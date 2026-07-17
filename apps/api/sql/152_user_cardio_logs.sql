-- User-facing cardio / conditioning activity log (all FitFo profiles).
-- Separate from strength completed_workouts and from coaching_cardio_logs.

create extension if not exists pgcrypto;

create table if not exists public.user_cardio_logs (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  logged_on       date not null default (timezone('utc', now()))::date,
  modality        text not null,
  -- run | walk | bike | row | elliptical | swim | hike | jump_rope | hiit | stair_climber | other
  duration_min    int not null check (duration_min > 0 and duration_min <= 24 * 60),
  distance        numeric(8, 2),
  distance_unit   text check (distance_unit is null or distance_unit in ('mi', 'km')),
  intensity       text,  -- easy | moderate | hard
  calories        int check (calories is null or (calories >= 0 and calories <= 5000)),
  avg_hr          smallint check (avg_hr is null or (avg_hr >= 40 and avg_hr <= 240)),
  notes           text,
  source          text not null default 'manual',
  created_at      timestamptz not null default timezone('utc', now()),
  updated_at      timestamptz not null default timezone('utc', now())
);

create index if not exists idx_user_cardio_logs_user_date
  on public.user_cardio_logs (user_id, logged_on desc, created_at desc);

alter table public.user_cardio_logs enable row level security;
-- service role via API; no anon policies

comment on table public.user_cardio_logs is
  'Manual cardio/conditioning sessions logged by FitFo users (calories, duration, modality).';
