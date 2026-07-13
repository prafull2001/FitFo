-- Trackable coaching referral links — coaches/creators tag Instagram posts (or any
-- promo) with ?ref=<code> on fitfo.app/<handle>. Conversions are stamped on
-- coaching_entitlements at checkout so ARR and the 70% creator cut can be shown
-- on the public referral dashboard.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_referral_links (
  id            uuid primary key default gen_random_uuid(),
  code          text not null,
  label         text not null,          -- e.g. "IG Reel — March 15"
  creator_name  text not null,
  creator_email text,
  coach_id      uuid not null references public.coaching_coaches(id) on delete cascade,
  coach_handle  text not null,
  created_at    timestamptz not null default now()
);

create unique index if not exists coaching_referral_links_code_key
  on public.coaching_referral_links (lower(code));

create index if not exists coaching_referral_links_creator_email_idx
  on public.coaching_referral_links (lower(creator_email))
  where creator_email is not null;

create index if not exists coaching_referral_links_coach_idx
  on public.coaching_referral_links (coach_id, created_at desc);

comment on table public.coaching_referral_links is
  'Trackable promo links for coaching storefronts. Append ?ref=<code> to fitfo.app/<handle>.';

alter table public.coaching_entitlements
  add column if not exists referral_link_id uuid
    references public.coaching_referral_links(id) on delete set null;

create index if not exists coaching_entitlements_referral_link_idx
  on public.coaching_entitlements (referral_link_id)
  where referral_link_id is not null;

comment on column public.coaching_entitlements.referral_link_id is
  'Set at checkout when the buyer arrived via a coaching referral link (?ref=).';
