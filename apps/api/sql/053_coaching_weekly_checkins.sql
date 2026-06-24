-- Weekly coaching check-ins.
--
-- The member submits one check-in per calendar week (Monday-anchored, UTC):
-- progress photos, current weight, and notes/questions for their coach. This is
-- distinct from coaching_daily_checkins (the lighter daily log) — the weekly
-- check-in is the headline ritual of the Coach Hub and requires photos + weight.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_checkins (
  id                uuid primary key default gen_random_uuid(),
  entitlement_id    uuid references public.coaching_entitlements(id) on delete set null,
  client_id         uuid not null references public.coaching_clients(id) on delete cascade,
  coach_id          uuid not null references public.coaching_coaches(id) on delete cascade,
  profile_id        uuid,
  weight            numeric,
  notes             text,
  -- Array of storage URLs for the week's progress photos.
  photo_urls        jsonb not null default '[]'::jsonb,
  -- Monday 00:00 UTC of the calendar week this check-in belongs to.
  week_start_date   date not null,
  submitted_at      timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Once per calendar week per client.
create unique index if not exists coaching_checkins_client_week_uidx
  on public.coaching_checkins (client_id, week_start_date);

-- Coach dashboards: a coach's check-ins, newest week first.
create index if not exists coaching_checkins_coach_week_idx
  on public.coaching_checkins (coach_id, week_start_date desc);

comment on table public.coaching_checkins is
  'Weekly member check-ins (photos + weight + notes). One row per (client_id, week_start_date). week_start_date is the Monday (UTC) of the calendar week.';
