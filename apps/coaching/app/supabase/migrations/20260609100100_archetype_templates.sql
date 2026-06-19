-- Archetype templates: 8 starting program shapes that Group clients are routed into.
-- Coaches author each template once, then per-client adaptation happens via program-generate.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS archetype_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  profile_text text NOT NULL,
  typical_shape text NOT NULL,
  weeks jsonb NOT NULL DEFAULT '[]'::jsonb,
  default_days_per_week int,
  default_setting text CHECK (default_setting IN ('gym', 'home', 'minimal_equipment', 'mixed')),
  safety_overrides text[] DEFAULT ARRAY[]::text[],
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, slug)
);

COMMENT ON TABLE archetype_templates IS
  'One template per archetype (lean_build, desk_cut, etc) per coach. The starting program block that the adaptive engine then personalizes per client.';
COMMENT ON COLUMN archetype_templates.slug IS
  'Stable identifier: lean_build, desk_cut, postpartum_return, mid_30s_reclaim, lower_body_focus, maintenance_lifter, back_friendly, athletic_crossover.';
COMMENT ON COLUMN archetype_templates.weeks IS
  'The program JSON in the same shape as clients.active_program.weeks. Adaptive engine takes this as the starting point.';
COMMENT ON COLUMN archetype_templates.safety_overrides IS
  'Keywords like postpartum, low_back, knee. Triggers safety-lint substitutions in program-generate when matched.';

CREATE INDEX IF NOT EXISTS idx_archetype_templates_coach ON archetype_templates(coach_id);
CREATE INDEX IF NOT EXISTS idx_archetype_templates_slug ON archetype_templates(slug);
CREATE INDEX IF NOT EXISTS idx_archetype_templates_active ON archetype_templates(coach_id, is_active) WHERE is_active = true;

-- Seed the 8 working-draft archetype slugs as empty rows for each existing coach.
-- Coaches fill in name/profile/weeks via the Programs > Library UI.
INSERT INTO archetype_templates (coach_id, slug, name, profile_text, typical_shape, default_days_per_week, default_setting, safety_overrides, weeks)
SELECT c.id, t.slug, t.name, t.profile_text, t.typical_shape, t.default_days, t.default_setting, t.safety_overrides, '[]'::jsonb
FROM coaches c
CROSS JOIN (VALUES
  ('lean_build', 'Lean Build', '15-20% BF, late teens to early 20s, wants size, no injuries, 4-6 days available', 'Hypertrophy PPL or U/L, high volume, progressive overload', 5, 'gym', ARRAY[]::text[]),
  ('desk_cut', 'Desk Cut', '30-50% overweight, sedentary worker, wants weight loss, no injuries, 3-4 days', 'Full body or U/L, moderate volume, conditioning add-ons', 4, 'gym', ARRAY[]::text[]),
  ('postpartum_return', 'Postpartum Return', 'New mom 0-12 months out, pelvic floor and low-back priority, 3 days, often home', 'Full body, controlled tempo, no axial loading, gradual return', 3, 'home', ARRAY['postpartum', 'low_back']),
  ('mid_30s_reclaim', 'Mid-30s Reclaim', '25-35% BF, was in shape years ago, juggling family, 3-4 days', 'Time-efficient U/L or PPL 4-day, recomp focus', 4, 'gym', ARRAY[]::text[]),
  ('lower_body_focus', 'Lower-Body Focus', 'Goals heavily glutes and lower body, gym, intermediate, 4-5 days', 'Lower-emphasis split with hypertrophy bias', 5, 'gym', ARRAY[]::text[]),
  ('maintenance_lifter', 'Maintenance Lifter', 'Already fit, wants structure plus community, not in a rush, 4-5 days', 'Periodized strength + size, lower-moderate volume', 4, 'gym', ARRAY[]::text[]),
  ('back_friendly', 'Back-Friendly', 'Low-back history, needs careful programming, any level', 'No deadlifts / dips / heavy axial squats, alternative compounds', 4, 'gym', ARRAY['low_back']),
  ('athletic_crossover', 'Athletic Crossover', 'Ex-athlete or sport-adjacent, conditioning matters, 4-5 days', 'Hybrid strength + conditioning, performance markers tracked', 5, 'gym', ARRAY[]::text[])
) AS t(slug, name, profile_text, typical_shape, default_days, default_setting, safety_overrides)
WHERE c.active = true
ON CONFLICT (coach_id, slug) DO NOTHING;
