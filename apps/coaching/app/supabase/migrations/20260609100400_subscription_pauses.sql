-- Subscription pauses: customers can pause 1, 2, or 3 months instead of canceling.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS subscription_pauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  paused_at timestamptz NOT NULL DEFAULT now(),
  resumes_at timestamptz NOT NULL,
  months_paused int NOT NULL CHECK (months_paused BETWEEN 1 AND 3),
  reason text,
  resumed_early_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resumed', 'expired', 'canceled')),
  stripe_pause_collection_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE subscription_pauses IS
  'Pause-vs-cancel mechanic. Customer requests 1-3mo pause. Stripe pauses billing. App surfaces pause banner. Data + community + wins all preserved. On resumes_at, cron flips status to expired and bills resume.';
COMMENT ON COLUMN subscription_pauses.stripe_pause_collection_id IS
  'Stripe subscription pause_collection behavior reference. Set when Stripe API is called.';
COMMENT ON COLUMN subscription_pauses.resumed_early_at IS
  'If customer manually resumes before resumes_at, timestamp captured here.';

CREATE INDEX IF NOT EXISTS idx_pauses_client ON subscription_pauses(client_id, paused_at DESC);
CREATE INDEX IF NOT EXISTS idx_pauses_active ON subscription_pauses(resumes_at) WHERE status = 'active';

-- Audit log for pause cron (the daily job that flips expired pauses back to active billing)
CREATE TABLE IF NOT EXISTS pause_resume_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ran_at timestamptz NOT NULL DEFAULT now(),
  pauses_resumed int NOT NULL DEFAULT 0,
  errors jsonb DEFAULT '[]'::jsonb
);
