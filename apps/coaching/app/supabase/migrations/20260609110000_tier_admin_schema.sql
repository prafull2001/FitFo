-- Admin schema for the multi-tier launch:
--   tier_configs: per-coach editable tier definitions (name, prices, position)
--   tier_features: master catalog of feature keys + customer-facing labels
--   tier_feature_assignments: per-coach per-tier inclusion of features
--
-- Coaches own these rows and can edit through the admin UI.
-- TIER_DEFINITIONS in app/index.html is the FALLBACK; DB is the source of truth.
--
-- Apply only when multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS tier_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  tier_slug text NOT NULL CHECK (tier_slug IN ('free','app','app_calls','solo','solo_calls','group')),
  label text NOT NULL,
  short_position text,
  price_monthly_cents integer NOT NULL DEFAULT 0 CHECK (price_monthly_cents >= 0),
  price_annual_cents integer NOT NULL DEFAULT 0 CHECK (price_annual_cents >= 0),
  is_visible boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  highlight boolean NOT NULL DEFAULT false,
  cta_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, tier_slug)
);

COMMENT ON TABLE tier_configs IS
  'Per-coach editable tier definitions. Coach admin UI writes here, public pricing page reads from here.';
COMMENT ON COLUMN tier_configs.is_visible IS
  'If false, tier hidden from public pricing page but still honored for existing subscribers.';
COMMENT ON COLUMN tier_configs.highlight IS
  'If true, render this tier card with the gold/featured treatment. Typically the Group tier.';

CREATE INDEX IF NOT EXISTS idx_tier_configs_coach ON tier_configs(coach_id);

-- Master feature catalog. Adding a new feature = inserting a row here, then assigning to tiers.
CREATE TABLE IF NOT EXISTS tier_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key text NOT NULL UNIQUE,
  customer_label text NOT NULL,
  category text NOT NULL DEFAULT 'app',
  sort_order integer NOT NULL DEFAULT 0,
  is_core boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE tier_features IS
  'Master catalog of feature_keys. The customer_label is what appears on the public pricing page bullet list.';
COMMENT ON COLUMN tier_features.category IS
  'Grouping: app, programs, community, coaching. Used to organize the coach admin UI.';
COMMENT ON COLUMN tier_features.is_core IS
  'If true, feature should always be on for Group tier and admin UI shows a lock icon.';

-- Per-coach per-tier feature assignments. Junction table.
CREATE TABLE IF NOT EXISTS tier_feature_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  tier_slug text NOT NULL CHECK (tier_slug IN ('free','app','app_calls','solo','solo_calls','group')),
  feature_key text NOT NULL REFERENCES tier_features(feature_key) ON DELETE CASCADE,
  included boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, tier_slug, feature_key)
);

CREATE INDEX IF NOT EXISTS idx_tier_features_coach ON tier_feature_assignments(coach_id, tier_slug);

-- Seed the master feature catalog with the keys used in TIER_DEFINITIONS
INSERT INTO tier_features (feature_key, customer_label, category, sort_order, is_core) VALUES
  -- community
  ('community_read',         'community lobby + wins read',              'community',  10, false),
  ('group_chat_read',        'read the group chat',                      'community',  11, false),
  ('group_chat_write',       'post in the group chat',                   'community',  12, false),
  -- app surfaces
  ('app_tracker',            'workout logger + tracker',                 'app',        20, false),
  ('nutrition',              'nutrition + macros + food DB',             'app',        21, false),
  ('calendar',               'calendar + trends + PR goals',             'app',        22, false),
  ('anatomy_demos',          'anatomy + exercise demos',                 'app',        23, false),
  ('habit_tracker',          'habit tracker + check-ins',                'app',        24, false),
  ('self_checkins',          'morning + nightly check-ins',              'app',        25, false),
  -- programs
  ('monthly_programs',       'monthly programs from the coaches',        'programs',   30, false),
  ('program_archive',        'back catalog of past programs',            'programs',   31, false),
  ('preweek_quiz',           'pre-week planning quiz',                   'programs',   32, false),
  ('auto_progression',       'auto load progression',                    'programs',   33, false),
  ('auto_adjust_week',       'auto adjust if life happens',              'programs',   34, false),
  ('auto_substitute',        'auto exercise swaps for injury or equipment','programs', 35, false),
  ('custom_program',         'custom program written for you',           'programs',   36, true),
  ('coach_review_weekly',    'coaches review your week',                 'programs',   37, true),
  ('program_rewrite_request','program rewrite requests',                 'programs',   38, true),
  -- coaching attention
  ('coach_voice_notes',      'voice notes from the coaches',             'coaching',   40, true),
  ('coach_checkin_replies',  'coach reply on your check-ins',            'coaching',   41, true),
  ('form_check_submit',      'form check video reviews',                 'coaching',   42, true),
  ('coach_dm',               'direct DM with the coaches',               'coaching',   43, true),
  -- calls
  ('call_listen',            'listen to the weekly call',                'community',  50, false),
  ('call_qa_submit',         'submit questions to the call',             'coaching',   51, true),
  ('call_speak',             'speak on the weekly call',                 'coaching',   52, true),
  ('surprise_calls',         'surprise mid-week calls',                  'coaching',   53, true),
  -- placement / recognition
  ('cohort_placement',       'monthly cohort placement',                 'community',  60, true),
  ('win_of_week',            'win of the week feature eligible',         'community',  61, true)
ON CONFLICT (feature_key) DO NOTHING;
