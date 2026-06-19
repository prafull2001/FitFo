-- Seeds the default tier_configs + tier_feature_assignments for every active coach.
-- Mirrors the TIER_DEFINITIONS object in app/index.html exactly.
-- Coaches can edit these after the seed; the SPA will pull from DB and override the hardcoded fallback.

INSERT INTO tier_configs (coach_id, tier_slug, label, short_position, price_monthly_cents, price_annual_cents, is_visible, display_order, highlight, cta_text)
SELECT c.id, t.tier_slug, t.label, t.short_position, t.price_monthly_cents, t.price_annual_cents, true, t.display_order, t.highlight, t.cta_text
FROM coaches c
CROSS JOIN (VALUES
  ('free',       'Free',           'See the room. Community read only.',                         0,     0,    0, false, 'join free community'),
  ('app',        'App',            'The tools. No programs, no calls.',                          2500,  24000, 1, false, 'start App'),
  ('app_calls',  'App + Calls',    'Tools plus listen-only on the weekly call.',                 5000,  48000, 2, false, 'start App + Calls'),
  ('solo',       'Solo Training',  'Adaptive programs from the coaches every month.',            5000,  48000, 3, false, 'start Solo Training'),
  ('solo_calls', 'Solo + Calls',   'Solo Training plus listen-only on the weekly call.',         7500,  72000, 4, false, 'start Solo + Calls'),
  ('group',      'Group Training', 'Custom weekly program plus both coaches in your week.',      10000, 96000, 5, true,  'start Group Training')
) AS t(tier_slug, label, short_position, price_monthly_cents, price_annual_cents, display_order, highlight, cta_text)
WHERE c.active = true
ON CONFLICT (coach_id, tier_slug) DO NOTHING;

-- Seed default feature assignments per the TIER_DEFINITIONS map.
-- This is the verbose part; written explicitly so the seed is auditable.

WITH tier_feature_pairs AS (
  SELECT t.tier_slug, f.feature_key FROM (VALUES
    -- Free
    ('free', 'community_read'),
    -- App
    ('app', 'community_read'), ('app', 'app_tracker'), ('app', 'nutrition'), ('app', 'calendar'),
    ('app', 'anatomy_demos'), ('app', 'habit_tracker'), ('app', 'self_checkins'),
    -- App + Calls
    ('app_calls', 'community_read'), ('app_calls', 'app_tracker'), ('app_calls', 'nutrition'), ('app_calls', 'calendar'),
    ('app_calls', 'anatomy_demos'), ('app_calls', 'habit_tracker'), ('app_calls', 'self_checkins'),
    ('app_calls', 'call_listen'),
    -- Solo Training
    ('solo', 'community_read'), ('solo', 'app_tracker'), ('solo', 'nutrition'), ('solo', 'calendar'),
    ('solo', 'anatomy_demos'), ('solo', 'habit_tracker'), ('solo', 'self_checkins'),
    ('solo', 'monthly_programs'), ('solo', 'program_archive'), ('solo', 'preweek_quiz'),
    ('solo', 'auto_progression'), ('solo', 'auto_adjust_week'), ('solo', 'auto_substitute'),
    ('solo', 'group_chat_read'),
    -- Solo + Calls
    ('solo_calls', 'community_read'), ('solo_calls', 'app_tracker'), ('solo_calls', 'nutrition'), ('solo_calls', 'calendar'),
    ('solo_calls', 'anatomy_demos'), ('solo_calls', 'habit_tracker'), ('solo_calls', 'self_checkins'),
    ('solo_calls', 'monthly_programs'), ('solo_calls', 'program_archive'), ('solo_calls', 'preweek_quiz'),
    ('solo_calls', 'auto_progression'), ('solo_calls', 'auto_adjust_week'), ('solo_calls', 'auto_substitute'),
    ('solo_calls', 'group_chat_read'), ('solo_calls', 'call_listen'),
    -- Group Training (everything)
    ('group', 'community_read'), ('group', 'app_tracker'), ('group', 'nutrition'), ('group', 'calendar'),
    ('group', 'anatomy_demos'), ('group', 'habit_tracker'), ('group', 'self_checkins'),
    ('group', 'monthly_programs'), ('group', 'program_archive'), ('group', 'preweek_quiz'),
    ('group', 'auto_progression'), ('group', 'auto_adjust_week'), ('group', 'auto_substitute'),
    ('group', 'custom_program'), ('group', 'coach_review_weekly'),
    ('group', 'call_listen'), ('group', 'call_qa_submit'), ('group', 'call_speak'), ('group', 'surprise_calls'),
    ('group', 'group_chat_read'), ('group', 'group_chat_write'),
    ('group', 'coach_voice_notes'), ('group', 'coach_checkin_replies'),
    ('group', 'form_check_submit'), ('group', 'coach_dm'),
    ('group', 'win_of_week'), ('group', 'cohort_placement'), ('group', 'program_rewrite_request')
  ) AS t(tier_slug, feature_key)
  JOIN tier_features f ON f.feature_key = t.feature_key
)
INSERT INTO tier_feature_assignments (coach_id, tier_slug, feature_key, included)
SELECT c.id, tfp.tier_slug, tfp.feature_key, true
FROM coaches c
CROSS JOIN tier_feature_pairs tfp
WHERE c.active = true
ON CONFLICT (coach_id, tier_slug, feature_key) DO NOTHING;
