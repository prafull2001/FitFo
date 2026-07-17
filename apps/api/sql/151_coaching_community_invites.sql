-- Community member invites: bring a friend → referrer gets 50% off next month.
-- Separate from creator affiliate ?ref= links (cash/ARR) and FitFo Pro referrals.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Per-member invite codes (one code per profile per coach community)
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_community_invite_codes (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null,
  referrer_profile_id  uuid not null,
  coach_id             uuid not null references public.coaching_coaches(id) on delete cascade,
  community_id         uuid references public.coaching_communities(id) on delete set null,
  created_at           timestamptz not null default now(),
  unique (referrer_profile_id, coach_id)
);

create unique index if not exists coaching_community_invite_codes_code_key
  on public.coaching_community_invite_codes (upper(code));

create index if not exists coaching_community_invite_codes_coach_idx
  on public.coaching_community_invite_codes (coach_id);

comment on table public.coaching_community_invite_codes is
  'Member share codes for community growth. Append ?invite=<code> to fitfo.app/<handle>.';

-- ---------------------------------------------------------------------------
-- 2. Referral ledger — one row per invited joiner per coach
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_community_referrals (
  id                      uuid primary key default gen_random_uuid(),
  invite_code_id          uuid references public.coaching_community_invite_codes(id) on delete set null,
  code                    text not null,
  referrer_profile_id     uuid not null,
  referred_profile_id     uuid not null,
  referred_entitlement_id uuid references public.coaching_entitlements(id) on delete set null,
  coach_id                uuid not null references public.coaching_coaches(id) on delete cascade,
  status                  text not null default 'pending'
                            check (status in ('pending', 'rewarded', 'failed', 'void')),
  reward_error            text,
  rewarded_at             timestamptz,
  created_at              timestamptz not null default now(),
  unique (referred_profile_id, coach_id)
);

create index if not exists coaching_community_referrals_referrer_idx
  on public.coaching_community_referrals (referrer_profile_id, created_at desc);

create index if not exists coaching_community_referrals_pending_idx
  on public.coaching_community_referrals (status, created_at)
  where status in ('pending', 'failed');

comment on table public.coaching_community_referrals is
  'Community invite attributions. Rewards referrer with 50% off next coaching invoice when the friend joins.';

-- ---------------------------------------------------------------------------
-- 3. Stamp invite code on entitlements at checkout
-- ---------------------------------------------------------------------------
alter table public.coaching_entitlements
  add column if not exists community_invite_code text;

create index if not exists coaching_entitlements_community_invite_idx
  on public.coaching_entitlements (upper(community_invite_code))
  where community_invite_code is not null;

comment on column public.coaching_entitlements.community_invite_code is
  'Member community invite code from storefront ?invite= (or claim). Used to reward the referrer.';
