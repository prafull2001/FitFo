-- Timed Pro access from public creator codes (e.g. Striker = 7-day paywall bypass).

alter table public.profiles
  add column if not exists creator_code_trial_code text null,
  add column if not exists creator_code_trial_expires_at timestamptz null;

comment on column public.profiles.creator_code_trial_code is
  'Normalized creator code used for the active timed Pro trial (audit / support).';

comment on column public.profiles.creator_code_trial_expires_at is
  'When the creator-code Pro bypass ends; after this the hard paywall applies again.';
