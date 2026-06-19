-- Reconcile migration drift ("set for life" fix).
--
-- Prod has clients.intended_tier + a 6-tier clients_tier_check that were applied
-- out-of-band, but NO migration codified them, and the latest tier migration
-- (20260610120000_pivot_coach_lab_solo_jacob.sql) NARROWED the check back to
-- (free,group). So a fresh-env / DR / CI rebuild from /supabase/migrations would
-- silently break ALL paid provisioning: free-signup's paid_intent INSERT 500s on
-- the missing column, and stripe-webhook's grant of app/solo/etc violates the
-- (free,group) CHECK. This migration makes the files reproduce live prod.
--
-- Idempotent + a no-op against current prod (column already exists, constraint
-- already allows all 6). Safe to run anywhere.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS intended_tier text;

ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_tier_check;
ALTER TABLE clients ADD CONSTRAINT clients_tier_check
  CHECK (tier = ANY (ARRAY['free','app','app_calls','solo','solo_calls','group']));
