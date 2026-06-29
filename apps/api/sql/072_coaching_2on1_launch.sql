-- 2:1 launch funnel: per-lead tracked link (fitfo.app/launch?u=TOKEN) + community
-- access code.
--
-- After someone texts FITFO, the Sendblue agent sends them their personal launch
-- link. The /launch page and its tracking redirects stamp the funnel below so the
-- admin sheet shows exactly who to follow up with:
--
--   launch_opened_at   → opened their personal launch link
--   ios_clicked_at     → tapped "Download on iOS"
--   android_clicked_at → tapped Android (interest capture; no Android app yet)
--   launch_paid_at     → started the $100/mo subscription (card charged)
--
-- On payment we mint a one-time community_access_code that unlocks the in-app
-- Jacob & Nuno community when redeemed from the app (code_redeemed_at).
--
-- Safe to re-run.

alter table public.coaching_2on1_presale_leads
  add column if not exists launch_token          text,
  add column if not exists launch_opened_at      timestamptz,
  add column if not exists ios_clicked_at        timestamptz,
  add column if not exists android_clicked_at    timestamptz,
  add column if not exists launch_paid_at        timestamptz,
  add column if not exists launch_subscription_id text,
  add column if not exists community_access_code text,
  add column if not exists code_issued_at        timestamptz,
  add column if not exists code_redeemed_at      timestamptz,
  add column if not exists redeemed_profile_id   uuid;

-- Tokens / codes are looked up on every launch-page hit and redemption, and must
-- be unique. Partial unique indexes so existing null rows don't collide.
create unique index if not exists coaching_2on1_presale_leads_launch_token_uidx
  on public.coaching_2on1_presale_leads (launch_token)
  where launch_token is not null;

create unique index if not exists coaching_2on1_presale_leads_access_code_uidx
  on public.coaching_2on1_presale_leads (community_access_code)
  where community_access_code is not null;

comment on column public.coaching_2on1_presale_leads.launch_token is
  'Unguessable per-lead token for fitfo.app/launch?u=TOKEN (tracked launch link).';
comment on column public.coaching_2on1_presale_leads.launch_opened_at is
  'First time the lead opened their personal launch link.';
comment on column public.coaching_2on1_presale_leads.ios_clicked_at is
  'When the lead tapped the iOS download button on the launch page.';
comment on column public.coaching_2on1_presale_leads.android_clicked_at is
  'When the lead tapped Android on the launch page (interest; no Android app yet).';
comment on column public.coaching_2on1_presale_leads.launch_paid_at is
  'When the lead started the $100/mo launch subscription (card charged).';
comment on column public.coaching_2on1_presale_leads.launch_subscription_id is
  'Stripe subscription id created at launch checkout.';
comment on column public.coaching_2on1_presale_leads.community_access_code is
  'One-time code that unlocks the in-app Jacob & Nuno community on redemption.';
comment on column public.coaching_2on1_presale_leads.code_redeemed_at is
  'When the access code was redeemed from the app (membership granted).';
comment on column public.coaching_2on1_presale_leads.redeemed_profile_id is
  'FitFo auth user id that redeemed the access code (community member profile).';
