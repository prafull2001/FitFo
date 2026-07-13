-- Rich referral funnel events: dwell time, form steps, device, approximate geo.
-- Complements coaching_referral_clicks (simple click counts).
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_referral_events (
  id               uuid primary key default gen_random_uuid(),
  session_id       text not null,
  referral_link_id uuid not null references public.coaching_referral_links(id) on delete cascade,
  code             text not null,
  event_type       text not null,
  step             text,
  duration_seconds int,
  device_type      text,
  country_code     text,
  region           text,
  timezone         text,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

create index if not exists coaching_referral_events_link_time_idx
  on public.coaching_referral_events (referral_link_id, created_at desc);

create index if not exists coaching_referral_events_session_idx
  on public.coaching_referral_events (session_id, created_at desc);

create index if not exists coaching_referral_events_type_step_idx
  on public.coaching_referral_events (event_type, step);

comment on table public.coaching_referral_events is
  'Funnel telemetry for referral storefront visits: dwell, form steps, device, geo.';

alter table public.coaching_referral_clicks
  add column if not exists session_id text,
  add column if not exists device_type text,
  add column if not exists country_code text,
  add column if not exists region text,
  add column if not exists timezone text,
  add column if not exists duration_seconds int;
