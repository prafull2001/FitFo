-- Creator pass codes redeem free Fitfo Pro access (stored per profile).

alter table public.profiles
  add column if not exists creator_pass_code text null,
  add column if not exists creator_pass_redeemed_at timestamptz null;

comment on column public.profiles.creator_pass_code is
  'Normalized creator pass code redeemed by this profile (audit / support).';

comment on column public.profiles.creator_pass_redeemed_at is
  'When this profile redeemed a creator pass for free Pro access.';
