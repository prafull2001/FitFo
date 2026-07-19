-- Coach discount links: "$X for first week" intro offers (fixed first invoice).
ALTER TABLE coaching_promo_codes
  ADD COLUMN IF NOT EXISTS intro_price_cents integer
    CHECK (intro_price_cents IS NULL OR intro_price_cents >= 100),
  ADD COLUMN IF NOT EXISTS intro_days integer
    CHECK (intro_days IS NULL OR (intro_days >= 1 AND intro_days <= 31));

COMMENT ON COLUMN coaching_promo_codes.intro_price_cents IS
  'Fixed first-invoice price in cents for intro-week offers (e.g. 100 = $1). NULL = percent-off discount.';
COMMENT ON COLUMN coaching_promo_codes.intro_days IS
  'Marketing duration for intro offers (typically 7). Billing still uses a once coupon on the monthly sub.';
