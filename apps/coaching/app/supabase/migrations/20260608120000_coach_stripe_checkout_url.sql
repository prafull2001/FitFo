-- Move STRIPE_GROUP_CHECKOUT_URL out of the SPA bundle into a coach-editable column.
-- Today coaches need a developer redeploy to swap the Stripe URL; that is days of
-- conversion lost per paste. This column lets coaches paste a live Stripe Payment
-- Link from Settings without any code change.

alter table coaches
  add column if not exists stripe_group_checkout_url text;

comment on column coaches.stripe_group_checkout_url is
  'Live Stripe Payment Link for the Group Training tier. Coaches paste this from Settings. When NULL/empty, the SPA shows the StartCheckoutModal waitlist flow instead of routing to Stripe.';

-- Backfill: no-op. Column starts null for everyone, including Jacob and Nuno,
-- until they paste a live URL from their Stripe dashboard.
