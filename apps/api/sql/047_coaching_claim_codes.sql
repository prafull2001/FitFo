-- Coaching entitlement claim codes.
--
-- Web buyers pay on fitfo.app/<handle> and may not have a FitFo app account yet
-- (auth is phone-OTP, so there's no reliable email/username to match on at
-- payment time). Instead, the webhook mints a short CLAIM CODE on the paid
-- entitlement. The buyer enters that code in the FitFo app to attach the
-- entitlement to their profile, which links them to the coach and unlocks
-- access. Decouples payment identity from app identity entirely.
--
-- Safe to re-run.

alter table public.coaching_entitlements
  add column if not exists claim_code text,
  add column if not exists claimed_at timestamptz;

-- One code per entitlement; lookups hit this on redeem.
create unique index if not exists coaching_entitlements_claim_code_uidx
  on public.coaching_entitlements (claim_code)
  where claim_code is not null;

comment on column public.coaching_entitlements.claim_code is
  'Short human-friendly code shown to the buyer post-checkout. Redeemed in the app to set profile_id (the link to the FitFo account). Null once minted+claimed is irrelevant; kept for support.';
comment on column public.coaching_entitlements.claimed_at is
  'When the buyer redeemed the claim code in the app (profile_id set).';
