-- 041_exercise_resolver.sql
-- Adds movement_pattern + primary_muscle_group to exercises,
-- exercise_fallbacks table, unmatched_exercise_queries table,
-- and a safe-upsert RPC for tracking unmatched queries.

-- ─── New columns on exercises ────────────────────────────────────────────────
ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS movement_pattern text,
  ADD COLUMN IF NOT EXISTS primary_muscle_group text;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_movement_pattern_chk;
ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_movement_pattern_chk
    CHECK (movement_pattern IS NULL OR movement_pattern IN (
      'horizontal_push','vertical_push','horizontal_pull','vertical_pull',
      'squat','hinge','lunge','hip_extension','knee_flexion','knee_extension',
      'hip_abduction','hip_adduction','elbow_flexion','elbow_extension',
      'shoulder_abduction','shoulder_flexion','shoulder_horizontal_abduction',
      'core_flexion','core_anti_extension','core_rotation',
      'calf_raise','carry','cardio'
    ));

CREATE INDEX IF NOT EXISTS idx_exercises_movement_pattern
  ON public.exercises (movement_pattern, primary_muscle_group)
  WHERE status = 'approved';

-- ─── exercise_fallbacks ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.exercise_fallbacks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id text NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  fallback_id text NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  priority    int  NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exercise_fallbacks_no_self_ref   CHECK (exercise_id <> fallback_id),
  CONSTRAINT exercise_fallbacks_unique_pair   UNIQUE (exercise_id, fallback_id),
  CONSTRAINT exercise_fallbacks_unique_priority UNIQUE (exercise_id, priority) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_exercise_fallbacks_exercise_priority
  ON public.exercise_fallbacks (exercise_id, priority);

ALTER TABLE public.exercise_fallbacks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anon_read_exercise_fallbacks"
  ON public.exercise_fallbacks FOR SELECT
  TO anon, authenticated
  USING (true);

-- ─── unmatched_exercise_queries ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.unmatched_exercise_queries (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  query                 text        NOT NULL,
  query_normalized      text        NOT NULL,
  confidence            numeric     NOT NULL DEFAULT 0,
  suggested_exercise_id text        REFERENCES public.exercises(id),
  resolved_to           text        REFERENCES public.exercises(id),
  source                text,
  occurrence_count      int         NOT NULL DEFAULT 1,
  reviewed_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  last_seen_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unmatched_queries_normalized_unique
  ON public.unmatched_exercise_queries (query_normalized);
CREATE INDEX IF NOT EXISTS idx_unmatched_queries_unreviewed
  ON public.unmatched_exercise_queries (reviewed_at)
  WHERE reviewed_at IS NULL;

ALTER TABLE public.unmatched_exercise_queries ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated read — service role write only.

-- ─── upsert_unmatched_query RPC ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.upsert_unmatched_query(
  p_query                text,
  p_query_normalized     text,
  p_confidence           numeric,
  p_suggested_exercise_id text DEFAULT NULL,
  p_source               text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SET search_path = public
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.unmatched_exercise_queries
    (query, query_normalized, confidence, suggested_exercise_id, source,
     occurrence_count, last_seen_at)
  VALUES
    (p_query, p_query_normalized, p_confidence, p_suggested_exercise_id,
     p_source, 1, now())
  ON CONFLICT (query_normalized) DO UPDATE SET
    occurrence_count      = unmatched_exercise_queries.occurrence_count + 1,
    last_seen_at          = now(),
    confidence            = GREATEST(unmatched_exercise_queries.confidence,
                                     EXCLUDED.confidence),
    suggested_exercise_id = COALESCE(EXCLUDED.suggested_exercise_id,
                                     unmatched_exercise_queries.suggested_exercise_id),
    source                = COALESCE(EXCLUDED.source,
                                     unmatched_exercise_queries.source);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.upsert_unmatched_query(text, text, numeric, text, text) FROM anon, authenticated;
