-- Weekly review flags: which Group clients need coach eyes this week.
-- Populated Sunday night by weekly-flag-engine cron. Drives the "Needs your eyes" section in WeeklyReviewQueue.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS weekly_review_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  week_start_date date NOT NULL,
  flag_kind text NOT NULL CHECK (flag_kind IN (
    'rpe_drift',          -- avg RPE crept up >1.5 over baseline last 2 weeks
    'adherence',          -- missed 2+ workouts last week
    'injury',             -- new injury reported in check-ins
    'equipment_change',   -- no gym this week, traveling, home only
    'plateau',            -- no load progression 2+ consecutive weeks
    'quiz_stale',         -- pre-week quiz: program is getting tedious / something off
    'quiz_quitting',      -- pre-week quiz: considering pausing or quitting
    'quiz_want_more',     -- pre-week quiz: want more from the coaches
    'manual_ask'          -- client clicked "ask the coaches about this week"
  )),
  flag_reason text,
  severity int NOT NULL DEFAULT 1 CHECK (severity BETWEEN 1 AND 3),  -- 1=soft, 2=normal, 3=urgent
  metadata jsonb DEFAULT '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by_coach text,
  resolution_action text,  -- 'approved', 'edited', 're_programmed', 'voice_note_sent', 'dismissed'
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, week_start_date, flag_kind)
);

COMMENT ON TABLE weekly_review_flags IS
  'One row per (client, week, flag_kind). Unresolved rows surface in the coach Monday queue. Resolved rows persist for trend analysis.';
COMMENT ON COLUMN weekly_review_flags.flag_kind IS
  'Hard flag categories from the proposal: rpe_drift, adherence, injury, equipment_change, plateau, quiz_stale, quiz_quitting, quiz_want_more, manual_ask.';
COMMENT ON COLUMN weekly_review_flags.severity IS
  '1=soft (coach may skip). 2=normal (should review). 3=urgent (injury, quitting signal). Sort order in queue.';

CREATE INDEX IF NOT EXISTS idx_flags_unresolved ON weekly_review_flags(week_start_date DESC, severity DESC)
  WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_flags_client ON weekly_review_flags(client_id, week_start_date DESC);

-- Track which weeks have completed flag engine processing
CREATE TABLE IF NOT EXISTS flag_engine_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start_date date NOT NULL UNIQUE,
  clients_processed int NOT NULL DEFAULT 0,
  flags_created int NOT NULL DEFAULT 0,
  duration_ms int,
  errors jsonb DEFAULT '[]'::jsonb,
  ran_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE flag_engine_runs IS
  'Audit log for the weekly-flag-engine cron. One row per week run.';
