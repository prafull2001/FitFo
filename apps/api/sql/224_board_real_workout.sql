-- Single shared definition of "a real (non-synthetic) completed_workouts
-- row" for admin-board consumers that don't have one inline yet.
--
-- ============================================================================
-- WHY THIS EXISTS
-- ============================================================================
-- completed_workouts holds synthetic rows that are not real training
-- sessions: rest-day backfills, admin streak restores, and streak-freeze
-- placeholders (tagged 'rest_day' / 'admin_streak_restore' / 'streak_freeze'
-- — see 181_rest_day_exclude_score_totals.sql and 211_streak_freeze.sql for
-- how/why they're written). Three board files already exclude them with the
-- same hand-written idiom: 215_board_retention.sql (`real_activity_days` /
-- `real_activity_rows`), 218_board_engagement.sql (`cw.is_real`), and
-- 223_board_daily.sql (`real_workouts`). A cross-section audit found five
-- OTHER board files reading the same table WITHOUT that filter —
-- 213_board_executive.sql (activation), 214_board_growth.sql (first-workout /
-- activation), 216_board_churn.sql (silent-churn / at-risk / win-back),
-- 217_board_screens.sql (workout proxy), and 221_board_community.sql
-- (friend-retention cohort) — so the exact same user could read as "still
-- training" on one tab and "zero real activity" on another, off the exact
-- same table. This migration gives those five (and any future consumer) one
-- definition to point at instead of re-hand-copying the tag list again.
--
-- The predicate below is copied verbatim from 215/218/223, which all agree
-- on it exactly (jsonb `tags` array via `?|`, plus a `workout_plan
-- ->> 'workout_type'` fallback, both against the same three tag literals) —
-- there was no disagreement between them to reconcile.
--
-- 215/218/223 KEEP their inline copies — this migration does not touch them
-- and they are not to be rewritten to use this (verified, working code;
-- no churn wanted). New consumers, and the five files being patched in this
-- same change, should use `public.real_completed_workouts` instead of
-- hand-copying the predicate a fourth time.
--
-- ============================================================================
-- WHY A VIEW, NOT (JUST) A FUNCTION
-- ============================================================================
-- Every one of the five broken call sites wants "the real rows" — a plain
-- table reference to filter, join, or run exists()/count()/max() against —
-- never a per-row boolean mixed into a larger boolean expression the way
-- 218's `is_real` column is. A view that already applies the filter is a
-- drop-in replacement for `public.completed_workouts` at all five sites
-- (same columns, same types, just fewer rows), so that's what this ships.
-- `tags` and `workout_plan` are both plain jsonb columns on
-- completed_workouts (005_workout_persistence.sql), so no per-row function
-- is needed to normalize a type before filtering.
--
-- Safe to re-run. Also created inline at the top of 213_board_executive.sql
-- so executive metrics apply without running this file first; keep this
-- migration for standalone apply and documentation.

create or replace view public.real_completed_workouts as
select cw.*
from public.completed_workouts cw
where not (
  coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore', 'streak_freeze']
  or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore', 'streak_freeze')
);

revoke all on public.real_completed_workouts from public, anon, authenticated;
grant select on public.real_completed_workouts to service_role;

comment on view public.real_completed_workouts is
  'completed_workouts rows that are real training sessions, i.e. NOT tagged rest_day / admin_streak_restore / streak_freeze (tags jsonb array or workout_plan->>''workout_type''). The one shared definition of "real workout" for board RPCs that do not already have their own verified inline copy (215/218/223 keep theirs on purpose — see header comment in 224_board_real_workout.sql). Same columns/types as completed_workouts; use in place of it wherever a query means "did this user actually train", not "does a completed_workouts row exist".';
