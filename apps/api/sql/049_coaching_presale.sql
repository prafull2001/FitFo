-- Coaching presale / waitlist — capture interest before an offer is live.
--
-- Pre-launch, coaches want a link that collects a phone number (no payment) so
-- they can gauge demand and later Twilio-blast the cohort a Stripe checkout link
-- on launch day. This adds:
--   1. coaching_coaches.presale_enabled — when true, the storefront shows the
--      "join the presale" capture form instead of (or above) the Buy button.
--   2. coaching_presale_leads — one row per interested person, per coach. The
--      admin dashboard lists these under each creator.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

alter table public.coaching_coaches
  add column if not exists presale_enabled boolean not null default false;

comment on column public.coaching_coaches.presale_enabled is
  'When true, fitfo.app/<handle> shows the presale signup (collect phone, no payment) instead of immediate checkout.';

create table if not exists public.coaching_presale_leads (
  id           uuid primary key default gen_random_uuid(),
  coach_id     uuid not null references public.coaching_coaches(id) on delete cascade,
  name         text,
  phone        text not null,
  email        text,
  -- Where the lead came from (handle page, a specific offer slug, etc.).
  source       text,
  -- Set once the launch text/checkout link has been sent to this lead.
  notified_at  timestamptz,
  created_at   timestamptz not null default now(),
  -- One lead per phone per coach (a refresh/resubmit updates, not duplicates).
  unique (coach_id, phone)
);

create index if not exists coaching_presale_leads_coach_idx
  on public.coaching_presale_leads (coach_id, created_at desc);

comment on table public.coaching_presale_leads is
  'Pre-launch interest signups per coach (phone-first, no payment). Source for the admin per-creator presale list and the eventual Twilio launch blast.';
