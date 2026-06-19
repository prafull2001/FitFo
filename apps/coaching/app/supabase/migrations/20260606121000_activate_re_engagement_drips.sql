-- R7 P0 fix: activate re-engagement drips
--
-- R7 found these three automations had is_active=false:
--   missed-day-poke, sunday-recap, hydration-nudge
--
-- The original drips migration gated activation on the
-- cron-trigger-evaluator being wired into pg_cron. Per CRON_SETUP.md,
-- jn-cron-trigger-eval is now scheduled to run every 5 minutes, so
-- these drips can fire safely without orphaned schedules.
--
-- This migration flips them on. Migrations are append-only, so the
-- earlier 20260528020000_activate_drips.sql is left untouched.

update automations
set is_active = true,
    updated_at = now()
where slug in ('missed-day-poke', 'sunday-recap', 'hydration-nudge');
