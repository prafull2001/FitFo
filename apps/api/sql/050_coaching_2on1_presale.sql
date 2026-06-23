-- 2:1 coaching presale / waitlist — standalone, not tied to a creator.
--
-- The marketing page at fitfo.app/coaching/jacob-and-nuno promotes the founder-run 2:1
-- coaching offer before it launches. It collects a name + phone (no payment) so
-- we can text the cohort a checkout link on launch day. Unlike
-- coaching_presale_leads (one row per *coach*), these leads belong to the
-- platform offer itself, so they live in their own table with no coach_id.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_2on1_presale_leads (
  id          uuid primary key default gen_random_uuid(),
  name        text,
  phone       text not null,
  -- Where the lead came from (landing page variant, campaign, etc.).
  source      text,
  -- Set once the launch text / checkout link has been sent to this lead.
  notified_at timestamptz,
  created_at  timestamptz not null default now(),
  -- One lead per phone (a refresh / resubmit updates, not duplicates).
  unique (phone)
);

create index if not exists coaching_2on1_presale_leads_created_idx
  on public.coaching_2on1_presale_leads (created_at desc);

comment on table public.coaching_2on1_presale_leads is
  'Pre-launch interest signups for the platform 2:1 coaching offer (phone-first, no payment). Source for the eventual launch-day Twilio blast.';
