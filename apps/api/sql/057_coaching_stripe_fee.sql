-- Track Stripe's processing fee per coaching transaction, and bump FitFo's
-- default platform fee from 15% -> 20%.
--
-- Charges run on FitFo's PLATFORM account, so Stripe deducts its processing fee
-- (e.g. 2.9% + $0.30) from FitFo's balance — FitFo absorbs it out of its own
-- cut. We snapshot that fee here (read from the charge's balance_transaction)
-- so the payouts dashboard can show FitFo's TRUE net:
--     true_platform_net = platform_fee_cents - stripe_fee_cents
-- The coach payout (net_cents) is unchanged: it never bears the Stripe fee.
--
-- Safe to re-run.

alter table public.coaching_transactions
  add column if not exists stripe_fee_cents int
    check (stripe_fee_cents is null or stripe_fee_cents >= 0);

comment on column public.coaching_transactions.stripe_fee_cents is
  'Stripe processing fee (minor units) FitFo paid on this charge, read from the charge''s balance_transaction. NULL when not yet resolved. FitFo absorbs it; true platform net = platform_fee_cents - stripe_fee_cents.';

-- Going forward, FitFo's cut defaults to 20%.
alter table public.coaching_coaches
  alter column platform_fee_bps set default 2000;

comment on column public.coaching_coaches.platform_fee_bps is
  'FitFo cut on each charge, in basis points (2000 = 20%). Applied to gross at payment time. FitFo absorbs Stripe processing fees out of this cut.';

-- Bring coaches still on the old 15% default up to 20%. Any coach on a custom
-- negotiated rate (anything other than 1500) is left untouched.
update public.coaching_coaches
  set platform_fee_bps = 2000
  where platform_fee_bps = 1500;
