-- Payment provider tagging for mixed Stripe / Commas (Fanbasis) history.
--
-- Coaching payments now run behind a PAYMENT_PROVIDER flag (default 'stripe').
-- These columns record which processor created a given entitlement, lead, or
-- transaction so reporting, reconciliation, and refunds stay unambiguous once
-- we start switching between providers.
--
-- Everything created before this migration is Stripe, so the column is nullable
-- and read as 'stripe' when absent (the app treats NULL as stripe). Commas
-- fulfillment stamps 'commas' explicitly.

alter table if exists public.coaching_entitlements
  add column if not exists payment_provider text;

alter table if exists public.coaching_transactions
  add column if not exists payment_provider text;

alter table if exists public.coaching_2on1_presale_leads
  add column if not exists payment_provider text,
  add column if not exists commas_checkout_session_id text,
  add column if not exists commas_subscription_id text;

-- Commas fulfillment reconciles a lead by the correlation ref we stamp on the
-- checkout session; the status poll and webhook both look it up by that value,
-- which is stored in stripe_checkout_session_id (provider-neutral column).
create index if not exists coaching_2on1_leads_commas_session_idx
  on public.coaching_2on1_presale_leads (commas_checkout_session_id);
