-- Promo codes: discount codes + free grant codes. Coaches create through admin UI.
--
-- discount: percentage off the tier price for the first N months (or forever)
-- free_grant: grants the named tier for N days without payment
-- existing_grant: not stored here; uses manual grant flow in admin

CREATE TABLE IF NOT EXISTS promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  code text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('discount', 'free_grant')),

  -- For kind=discount
  discount_pct integer CHECK (discount_pct BETWEEN 1 AND 100),
  discount_duration_months integer,  -- NULL = forever; integer = first N months
  applies_to_tier text CHECK (applies_to_tier IN ('any','app','app_calls','solo','solo_calls','group')),

  -- For kind=free_grant
  grant_tier text CHECK (grant_tier IN ('app','app_calls','solo','solo_calls','group')),
  grant_duration_days integer DEFAULT 30,

  -- Common
  max_uses integer,  -- NULL = unlimited
  used_count integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,

  UNIQUE (coach_id, code)
);

COMMENT ON TABLE promo_codes IS
  'Coach-managed promo codes. discount = percent off Stripe price. free_grant = direct tier grant without payment.';
COMMENT ON COLUMN promo_codes.applies_to_tier IS
  'For discount codes: which tier the discount applies to. "any" means any paid tier.';
COMMENT ON COLUMN promo_codes.discount_duration_months IS
  'NULL = forever discount. Integer = applies only to first N billing cycles.';
COMMENT ON COLUMN promo_codes.grant_duration_days IS
  'For free_grant: how many days the granted tier lasts. Default 30. After expiry, client drops to free.';

CREATE INDEX IF NOT EXISTS idx_promo_codes_coach ON promo_codes(coach_id);
CREATE INDEX IF NOT EXISTS idx_promo_codes_active ON promo_codes(coach_id, active) WHERE active = true;
CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_codes_lookup ON promo_codes(coach_id, lower(code));

CREATE TABLE IF NOT EXISTS promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_code_id uuid NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
  client_email text,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  tier_at_redemption text,
  metadata jsonb DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_redemptions_code ON promo_redemptions(promo_code_id);
CREATE INDEX IF NOT EXISTS idx_redemptions_client ON promo_redemptions(client_id);

-- Track manual grants the coach gives to existing clients (separate from code redemptions).
-- e.g. "give Sarah free Group Training for a month"
CREATE TABLE IF NOT EXISTS manual_tier_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  granted_tier text NOT NULL CHECK (granted_tier IN ('free','app','app_calls','solo','solo_calls','group')),
  previous_tier text,
  duration_days integer DEFAULT 30,
  expires_at timestamptz,
  reason text,
  active boolean NOT NULL DEFAULT true,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by text
);

COMMENT ON TABLE manual_tier_grants IS
  'Coach-initiated tier grants for existing clients (e.g. comping a friend, fixing a billing issue, beta access). Separate from promo_codes.';

CREATE INDEX IF NOT EXISTS idx_grants_coach ON manual_tier_grants(coach_id);
CREATE INDEX IF NOT EXISTS idx_grants_active ON manual_tier_grants(client_id, active) WHERE active = true;

-- Mark fake-checkout test accounts so we can clean them up later
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tier_granted_via text,   -- 'stripe', 'fake_checkout', 'promo_code', 'manual_grant'
  ADD COLUMN IF NOT EXISTS tier_grant_expires_at timestamptz;

COMMENT ON COLUMN clients.is_test IS
  'True for accounts created via fake-checkout for demo/QA. Can be bulk-deleted with DELETE FROM clients WHERE is_test = true.';
COMMENT ON COLUMN clients.tier_granted_via IS
  'How this client landed on their current tier. Used for analytics + audit.';
COMMENT ON COLUMN clients.tier_grant_expires_at IS
  'For promo_grant and manual_grant: when the grant expires and client drops to free. NULL = permanent (Stripe-backed).';

CREATE INDEX IF NOT EXISTS idx_clients_test ON clients(is_test) WHERE is_test = true;
CREATE INDEX IF NOT EXISTS idx_clients_grant_expires ON clients(tier_grant_expires_at) WHERE tier_grant_expires_at IS NOT NULL;
