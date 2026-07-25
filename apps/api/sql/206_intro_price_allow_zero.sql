-- Allow $0 intro offers (free trial: card down today, charge after intro_days).
DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  WHERE t.relname = 'coaching_promo_codes'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%intro_price_cents%'
  LIMIT 1;
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE coaching_promo_codes DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE coaching_promo_codes
  ADD CONSTRAINT coaching_promo_codes_intro_price_cents_check
  CHECK (intro_price_cents IS NULL OR intro_price_cents >= 0);

COMMENT ON COLUMN coaching_promo_codes.intro_price_cents IS
  'Fixed first-invoice price in cents for intro offers (0 = free trial via Stripe trial_period_days; e.g. 100 = $1). NULL = percent-off discount.';

COMMENT ON COLUMN coaching_promo_codes.intro_days IS
  'Intro duration in days (typically 7). For $0 intros this drives Stripe trial_period_days; for $1+ it is marketing copy with a once coupon on the monthly sub.';
