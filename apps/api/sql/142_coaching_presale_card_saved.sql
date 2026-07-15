-- Solo coach waitlist: stamp when Stripe card-reserve checkout completes.
-- Mirrors coaching_2on1_presale_leads.card_saved_at so Admin → Business
-- "Card down" can trust the lead row (not only reserved entitlements).

alter table public.coaching_presale_leads
  add column if not exists card_saved_at timestamptz,
  add column if not exists stripe_customer_id text;

comment on column public.coaching_presale_leads.card_saved_at is
  'Set when the buyer completes presale card-reserve Checkout (card on file).';

comment on column public.coaching_presale_leads.stripe_customer_id is
  'Stripe customer id from the reservation Checkout Session.';

create index if not exists coaching_presale_leads_card_saved_idx
  on public.coaching_presale_leads (coach_id, card_saved_at desc)
  where card_saved_at is not null;

-- Repair holds that Stripe marked active before launch charged (granted_at null).
-- Those rows were dropping out of both Paid and Card down on the business board.
update public.coaching_entitlements
set
  status = 'reserved',
  access_active = false,
  revoked_at = null,
  updated_at = now()
where status = 'active'
  and granted_at is null;
