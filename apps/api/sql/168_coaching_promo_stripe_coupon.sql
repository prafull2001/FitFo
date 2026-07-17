-- Cache the Stripe Coupon id used for a coach discount link.
ALTER TABLE coaching_promo_codes
  ADD COLUMN IF NOT EXISTS stripe_coupon_id text;

COMMENT ON COLUMN coaching_promo_codes.stripe_coupon_id IS
  'Stripe Coupon id created for this discount (percent + duration). Reused across redemptions.';
