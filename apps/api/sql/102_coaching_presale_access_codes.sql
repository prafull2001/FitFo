-- Per-coach presale access codes (e.g. JW-XXXXXX for Jesse Wilson).
--
-- Admin manual SMS outreach mints a one-time community_access_code on
-- coaching_presale_leads. The mobile app redeems it on the coaching community
-- entry screen — same flow as Jacob & Nuno JN- codes, but scoped to the lead's
-- coach instead of the 2:1 launch table.
--
-- Safe to re-run.

alter table public.coaching_presale_leads
  add column if not exists community_access_code text,
  add column if not exists code_issued_at        timestamptz,
  add column if not exists code_redeemed_at      timestamptz,
  add column if not exists redeemed_profile_id   uuid;

create unique index if not exists coaching_presale_leads_access_code_uidx
  on public.coaching_presale_leads (community_access_code)
  where community_access_code is not null;

comment on column public.coaching_presale_leads.community_access_code is
  'One-time code (e.g. JW-XXXXXX) that unlocks the coach community on app redemption.';
comment on column public.coaching_presale_leads.code_redeemed_at is
  'When the access code was redeemed from the app.';
comment on column public.coaching_presale_leads.redeemed_profile_id is
  'FitFo auth user id that redeemed the access code.';
