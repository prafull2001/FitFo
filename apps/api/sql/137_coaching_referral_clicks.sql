-- Referral link click events — storefront visits with ?ref=<code>.
-- Payments are derived from coaching_transactions via attributed entitlements.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_referral_clicks (
  id               uuid primary key default gen_random_uuid(),
  referral_link_id uuid not null references public.coaching_referral_links(id) on delete cascade,
  code             text not null,
  coach_handle     text,
  referrer         text,
  clicked_at       timestamptz not null default now()
);

create index if not exists coaching_referral_clicks_link_time_idx
  on public.coaching_referral_clicks (referral_link_id, clicked_at desc);

create index if not exists coaching_referral_clicks_code_time_idx
  on public.coaching_referral_clicks (lower(code), clicked_at desc);

comment on table public.coaching_referral_clicks is
  'One row per storefront visit that included a valid coaching ?ref= code.';
