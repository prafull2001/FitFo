-- 2026-06-10 PIVOT: Coach Lab, Jacob solo, Group Training only.
--
-- Final pivot landing. Two prior partial pivots happened:
--   - 20260605200000_pivot_jacob_only_group_only.sql (dropped 1-on-1 cols)
--   - 20260605220000_restore_nuno.sql (restored Nuno)
--   - 20260609100000_multi_tier_schema.sql (widened tier to 6 slugs)
--
-- The Friday licensing deal makes this final: Jacob solo, single Group Training
-- tier, brand placeholder "Coach Lab". Schema stays multi-coach for future
-- licensees. UI hardcodes Jacob.
--
-- This migration:
--   1. Backfills any clients.tier in ('app', 'app_calls', 'solo', 'solo_calls')
--      to 'group'. Test accounts in those tiers all upgrade. No customer rows
--      exist on those tiers in prod, so this is a no-op for revenue.
--   2. Narrows clients.tier check constraint back to ('free', 'group').
--   3. Deletes tier_configs + tier_feature_assignments for the 4 intermediate
--      tier slugs. Leaves only free + group rows.
--   4. Deletes Nuno's coach row (handle='nuno', UUID b50affa6...). Cascades
--      to voice_calibration + coach_philosophy_rules + any historical FKs.
--      Nuno's philosophy rules already archived at
--      _archived/nuno_philosophy_rules_2026-06-05.json. Active coach clients
--      assigned to Nuno get reassigned to Jacob before the delete to avoid
--      orphaned coach_id.
--   5. Updates Jacob's coach row brand_name to 'Coach Lab' (placeholder until
--      Jacob picks a final brand). Other coach fields stay intact.
--   6. Drops the 4 intermediate-tier Stripe URL columns on coaches if they
--      exist: stripe_app_url, stripe_app_calls_url, stripe_solo_url,
--      stripe_solo_calls_url. Group + free are the only payment surfaces now.
--
-- Idempotent: every step uses IF EXISTS / WHERE-guards so re-running the
-- migration is safe.

-- ============================================================
-- 1. Backfill stranded tier values to 'group'
-- ============================================================
UPDATE clients
   SET tier = 'group',
       tier_changed_at = now()
 WHERE tier IN ('app', 'app_calls', 'solo', 'solo_calls');

UPDATE leads
   SET tier_interest = 'group'
 WHERE tier_interest IN ('app', 'app_calls', 'solo', 'solo_calls');

-- ============================================================
-- 2. Narrow clients.tier check constraint to (free, group)
-- ============================================================
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_tier_check;
ALTER TABLE clients ADD CONSTRAINT clients_tier_check
  CHECK (tier IN ('free', 'group'));

-- ============================================================
-- 3. Delete tier_configs + assignments for intermediate slugs
-- ============================================================
DELETE FROM tier_feature_assignments
 WHERE tier_slug IN ('app', 'app_calls', 'solo', 'solo_calls');

DELETE FROM tier_configs
 WHERE tier_slug IN ('app', 'app_calls', 'solo', 'solo_calls');

-- ============================================================
-- 4. Reassign Nuno's clients to Jacob, then delete Nuno
-- ============================================================
DO $$
DECLARE
  jacob_id uuid := 'effe4529-0af5-4850-8b17-12debedc1b4a';
  nuno_id  uuid := 'b50affa6-8515-4c90-a619-1fce62ed4bb5';
BEGIN
  IF EXISTS (SELECT 1 FROM coaches WHERE id = nuno_id) THEN
    UPDATE clients
       SET assigned_coach_id = jacob_id
     WHERE assigned_coach_id = nuno_id;
    UPDATE clients
       SET coach_id = jacob_id
     WHERE coach_id = nuno_id;
    DELETE FROM coaches WHERE id = nuno_id;
  END IF;
END $$;

-- ============================================================
-- 5. Update Jacob's coach row brand_name placeholder
-- ============================================================
UPDATE coaches
   SET brand_name = 'Coach Lab'
 WHERE id = 'effe4529-0af5-4850-8b17-12debedc1b4a';

-- ============================================================
-- 6. Drop unused intermediate-tier Stripe URL columns on coaches
-- ============================================================
ALTER TABLE coaches
  DROP COLUMN IF EXISTS stripe_app_url,
  DROP COLUMN IF EXISTS stripe_app_calls_url,
  DROP COLUMN IF EXISTS stripe_solo_url,
  DROP COLUMN IF EXISTS stripe_solo_calls_url;

-- Done. Single-coach-pair model resolves to solo Jacob in the UI.
-- coach_id + assigned_coach_id columns stay in place. Future licensee = new
-- coaches row + new subdomain pointing at the same code.
