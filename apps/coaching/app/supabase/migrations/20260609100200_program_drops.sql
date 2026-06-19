-- Program drops: monthly programs that Solo Training subscribers can pick from.
-- Each month Jacob and Nuno publish 4-5 programs: personal blocks + curated archive picks.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS program_drops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  drop_month date NOT NULL,  -- e.g. 2026-07-01 means "July 2026 drop"
  kind text NOT NULL CHECK (kind IN ('personal', 'curated')),
  name text NOT NULL,
  short_description text,
  archetype_tags text[] DEFAULT ARRAY[]::text[],
  weeks jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE program_drops IS
  'Monthly programs published for Solo Training subscribers. Personal blocks (what the coach is doing themselves this month) + curated archive picks.';
COMMENT ON COLUMN program_drops.drop_month IS
  'First day of the month this program drops in. Solo clients can pick from any month, latest by default.';
COMMENT ON COLUMN program_drops.kind IS
  'personal = coach is training this themselves this month. curated = archive pick selected for this month.';
COMMENT ON COLUMN program_drops.archetype_tags IS
  'Tags like lean_build, cut, postpartum. Lets Solo clients filter to programs that match their goals.';

CREATE INDEX IF NOT EXISTS idx_program_drops_coach ON program_drops(coach_id);
CREATE INDEX IF NOT EXISTS idx_program_drops_month ON program_drops(drop_month DESC);
CREATE INDEX IF NOT EXISTS idx_program_drops_active ON program_drops(coach_id, drop_month DESC) WHERE is_active = true;

-- Solo clients pick a program drop and it becomes their active_program.
-- We track which drop a client is running for "back-catalog" UI on Solo.
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS active_program_drop_id uuid REFERENCES program_drops(id) ON DELETE SET NULL;

COMMENT ON COLUMN clients.active_program_drop_id IS
  'For Solo tier: which program_drop the client picked. NULL for Group (custom-authored) and Free/App (no program).';

CREATE INDEX IF NOT EXISTS idx_clients_active_drop ON clients(active_program_drop_id) WHERE active_program_drop_id IS NOT NULL;
