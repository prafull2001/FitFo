-- ============================================================================
-- Activate the welcome + nurture drips so leads + new clients actually
-- receive the automation emails. (Was off by default so the seed didn't
-- accidentally fire to test data.)
--
-- Idempotent, safe to re-run.
-- ============================================================================

update automations
  set is_active = true,
      updated_at = now()
  where slug in (
    'new-lead-nurture',
    'no-show-recovery',
    'group-onboarding',
    'one-on-one-onboarding'
  );

-- The cron-based ones (missed-day-poke, sunday-recap, hydration-nudge) stay
-- off until the cron-trigger-evaluator is wired into pg_cron. Activating
-- them now would silently no-op anyway.
