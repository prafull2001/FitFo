-- Multi-tier launch: expand tier enum + per-client tier metadata + per-tier coach Stripe URLs.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

-- ============================================================
-- 1. Expand clients.tier check constraint
-- ============================================================
-- Old: ('free', 'group')
-- New: ('free', 'app', 'app_calls', 'solo', 'solo_calls', 'group')
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_tier_check;
ALTER TABLE clients ADD CONSTRAINT clients_tier_check
  CHECK (tier IN ('free', 'app', 'app_calls', 'solo', 'solo_calls', 'group'));

-- ============================================================
-- 2. New per-client tier metadata columns
-- ============================================================
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS archetype_id text,
  ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'annual')),
  ADD COLUMN IF NOT EXISTS paused_until timestamptz,
  ADD COLUMN IF NOT EXISTS pause_resumes_at timestamptz,
  ADD COLUMN IF NOT EXISTS tier_changed_at timestamptz;

COMMENT ON COLUMN clients.archetype_id IS
  'Archetype slug (e.g. lean_build, desk_cut). Routes Group clients into the right starting template. NULL for non-Group tiers.';
COMMENT ON COLUMN clients.billing_cycle IS
  'monthly = standard billing. annual = paid yearly with 20 percent discount.';
COMMENT ON COLUMN clients.paused_until IS
  'If non-null, subscription is paused and the app surfaces a Resume CTA. Webhook from subscription-pause sets this.';

CREATE INDEX IF NOT EXISTS idx_clients_archetype ON clients(archetype_id) WHERE archetype_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clients_paused ON clients(paused_until) WHERE paused_until IS NOT NULL;

-- ============================================================
-- 3. Per-tier Stripe Payment Link URLs on coaches
-- ============================================================
-- Each coach (or joint coach entity) stores 5 Payment Link URLs, one per paid tier.
-- coaches.stripe_group_checkout_url already exists from prior migration; kept for backward compat.
ALTER TABLE coaches
  ADD COLUMN IF NOT EXISTS stripe_app_url text,
  ADD COLUMN IF NOT EXISTS stripe_app_calls_url text,
  ADD COLUMN IF NOT EXISTS stripe_solo_url text,
  ADD COLUMN IF NOT EXISTS stripe_solo_calls_url text,
  ADD COLUMN IF NOT EXISTS stripe_group_url text;

COMMENT ON COLUMN coaches.stripe_app_url IS
  'Stripe Payment Link for the $25 App tier. Both monthly + annual price tiers configured inside the Payment Link.';
COMMENT ON COLUMN coaches.stripe_app_calls_url IS
  'Stripe Payment Link for the $50 App + Calls tier.';
COMMENT ON COLUMN coaches.stripe_solo_url IS
  'Stripe Payment Link for the $50 Solo Training tier.';
COMMENT ON COLUMN coaches.stripe_solo_calls_url IS
  'Stripe Payment Link for the $75 Solo + Calls tier.';
COMMENT ON COLUMN coaches.stripe_group_url IS
  'Stripe Payment Link for the $100 Group Training tier. Duplicate of stripe_group_checkout_url for the new tier surface; legacy column stays for backward compat.';
