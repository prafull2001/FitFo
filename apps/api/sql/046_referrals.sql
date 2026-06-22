-- Referral program — invite loop with dual Pro-month incentives.
--
-- Reward mechanism reuses FitFo's existing server-side Pro grant pattern
-- (see creator_code_trial_expires_at / fitfo_pro_access.py): a referral reward
-- is just a time-boxed Pro window, honored by profile_has_fitfo_pro_access.
-- No Apple Offer Codes / RevenueCat grants needed.
--
-- Attribution model (per product decision): reward the REFERRER on the friend's
-- signup; the friend enters/pastes the invite code at signup (no deferred
-- deep-link vendor in v1). Guards live in services.referrals: no self-referral,
-- one attribution per referred account, referrer != referred.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Referral identity + generic Pro bonus window on the profile
-- ---------------------------------------------------------------------------
alter table public.profiles
  -- Each user's shareable code (e.g. ARJUN-7QK2). Generated on first request.
  add column if not exists referral_code         text,
  -- Generic timed Pro grant, the stackable target for ALL referral rewards
  -- (kept separate from creator_code_trial so the two never overwrite).
  add column if not exists pro_bonus_expires_at  timestamptz,
  add column if not exists pro_bonus_source      text;

create unique index if not exists profiles_referral_code_key
  on public.profiles (upper(referral_code))
  where referral_code is not null;

comment on column public.profiles.referral_code is
  'User''s personal invite code (case-insensitive unique). Drives fitfo.app/i/<code>.';
comment on column public.profiles.pro_bonus_expires_at is
  'Server-side timed Pro access from referral rewards. Honored by fitfo_pro_access; extended (never shortened) as rewards stack.';

-- ---------------------------------------------------------------------------
-- 2. Referral ledger — one row per referred account (progress tracking)
-- ---------------------------------------------------------------------------
create table if not exists public.referrals (
  id                 uuid primary key default gen_random_uuid(),
  referrer_id        uuid not null references public.profiles(id) on delete cascade,
  -- The invited account. Unique: an account can only ever be referred once.
  referred_id        uuid not null references public.profiles(id) on delete cascade,
  code               text not null,
  status             text not null default 'qualified'
                       check (status in ('pending','qualified','rewarded','void')),
  -- What unlocked the referrer reward (signup in v1; first_workout later).
  qualifying_event   text not null default 'signup',
  referrer_reward_days int not null default 30,
  referred_reward_days int not null default 30,
  reward_granted_at  timestamptz,
  created_at         timestamptz not null default now(),
  unique (referred_id)
);

create index if not exists referrals_referrer_idx
  on public.referrals (referrer_id, created_at desc);

comment on table public.referrals is
  'One row per referred account. Powers the in-app progress tracker (active referrals + unlocked rewards). referred_id is unique so a friend counts once.';
