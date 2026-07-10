-- 114_coaching_diet_targets.sql
-- Diet formula additions: persist the cut/maintain/bulk tier + the maintenance
-- anchor alongside the client's daily macro targets, and a source flag so an
-- intake re-submit's auto-recompute never clobbers a manual (coach/client) edit.
-- Idempotent — safe to re-run.

alter table if exists coaching_nutrition_targets
    add column if not exists goal_tier text;

alter table if exists coaching_nutrition_targets
    add column if not exists maintenance_calories integer;

alter table if exists coaching_nutrition_targets
    add column if not exists bmr integer;

-- 'auto'  = computed from intake (safe to recompute on re-submit)
-- 'manual'= the client edited their own targets
-- 'coach' = the coach pinned the diet in the Diet view
alter table if exists coaching_nutrition_targets
    add column if not exists source text default 'auto';

-- The intake already has a sex column in 036; ensure it exists for the BMR term.
alter table if exists coaching_intake_responses
    add column if not exists sex text;
