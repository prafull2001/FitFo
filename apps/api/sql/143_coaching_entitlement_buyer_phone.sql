-- Link reserved entitlements back to waitlist leads by phone (Card down badge).
-- Checkout metadata already has phone; persist it so roster enrichment works
-- even when the lead row never got card_saved_at / email stamped.

alter table public.coaching_entitlements
  add column if not exists buyer_phone text;

comment on column public.coaching_entitlements.buyer_phone is
  'Buyer phone from Checkout metadata (presale reserve). Used to match '
  'coaching_presale_leads when card_saved_at is missing.';

create index if not exists coaching_entitlements_buyer_phone_idx
  on public.coaching_entitlements (coach_id, buyer_phone)
  where buyer_phone is not null;
