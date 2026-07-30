-- Streak freezes — a limited, earned item that preserves a workout streak
-- when a day was missed (Duolingo's streak-freeze mechanic). Rigid streaks
-- cause churn on an accidental miss; a freeze removes that cliff without
-- devaluing the streak (it is scarce — earned, not free).
--
-- Mechanic: a member earns a freeze (streak milestone, admin grant, or a
-- signup bonus). Spending one backfills a synthetic completed_workouts row
-- for the missed local day (tags = ['streak_freeze'], workout_plan
-- workout_type = 'streak_freeze'), anchored to LOCAL NOON of that day —
-- exactly the trick rest_day already uses to keep a streak island unbroken
-- (see app/services/rest_day_streak.py::log_rest_day and
-- 181_rest_day_exclude_score_totals.sql). This requires NO change to how
-- streak LENGTH is computed: all three independent implementations —
-- public.streak_leaderboard (below), admin_user_streak.py::streak_stats, and
-- mobile stats.ts::getStreakDays — treat ANY completed_workouts row with a
-- non-null completed_at as filling that day's island, tag-agnostic. Simply
-- inserting the row is enough.
--
-- public.profile_streak_freezes is a LEDGER, not a counter: one row per
-- freeze. earned_at / earned_reason record how/when it was granted;
-- consumed_at / consumed_for_local_date record when and for which missed day
-- it was spent (both null while unconsumed). Balance = count of rows where
-- consumed_at is null.
--
-- ============================================================================
-- HAZARD — read this before touching totals in a follow-up migration.
-- ============================================================================
-- Tag-exclusion lists that keep non-workout rows (rest_day,
-- admin_streak_restore, and now streak_freeze) out of "real workout" totals
-- are hand-duplicated across the codebase. This migration deliberately does
-- NOT touch any of them — it only adds the ledger table and lets the API
-- write 'streak_freeze'-tagged rows. A freeze consumed today WILL inflate
-- total_workouts / workout_days wherever those lists have not yet been
-- updated, the same way rest_day briefly did before migration 181 fixed it.
--
-- The three function bodies a follow-up migration must patch to add
-- 'streak_freeze' alongside 'rest_day' / 'admin_streak_restore':
--   1. public.streak_leaderboard(uuid, integer) — the `totals` CTE.
--      WARNING: migration 200 recreated this function "identical to
--      migration 106" and thereby SILENTLY REVERTED the tag filter that 181
--      added. Before patching, verify what is actually live in the database
--      — the newest .sql file on disk (181) may not match reality. Do NOT
--      blindly recreate streak_leaderboard again without first confirming
--      the live body, or this migration will repeat that exact mistake.
--   2. public.fitfo_score_weeks(uuid) — the `workout_days` CTE
--      (sql/181_rest_day_exclude_score_totals.sql).
--   3. public.fitfo_score_weeks_for_users(uuid[]) — the `workout_days` CTE
--      (sql/181_rest_day_exclude_score_totals.sql).
-- All three currently filter with the idiom:
--   coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore']
--   or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore')
-- The follow-up just needs 'streak_freeze' added to that array / IN-list in
-- each place (after confirming #1's live state). Getting the ledger + row
-- insertion right here is the deliverable this migration ships; silently
-- clobbering streak_leaderboard a second time is the failure mode this
-- migration is written to avoid by NOT touching it.
-- ============================================================================
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.profile_streak_freezes (
  id                      uuid primary key default gen_random_uuid(),
  profile_id              uuid not null references public.profiles(id) on delete cascade,
  earned_at               timestamptz not null default now(),
  earned_reason           text not null,
  consumed_at             timestamptz,
  consumed_for_local_date date,
  created_at              timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profile_streak_freezes_earned_reason_check'
  ) then
    alter table public.profile_streak_freezes
      add constraint profile_streak_freezes_earned_reason_check
      check (earned_reason in ('streak_milestone', 'grant', 'signup'));
  end if;
end $$;

-- One freeze consumed per user per missed day. This is also the safety net
-- consume_freeze relies on for double-consumption: a race that tries to spend
-- two freezes on the same local date hits this index and the API maps the
-- violation to the "already_covered" error instead of burning a second
-- freeze.
create unique index if not exists profile_streak_freezes_consumed_date_key
  on public.profile_streak_freezes (profile_id, consumed_for_local_date)
  where consumed_for_local_date is not null;

-- Balance read path: unconsumed freezes for a profile, oldest first (freezes
-- are spent oldest-first so earned_reason/earned_at stay meaningful history).
create index if not exists profile_streak_freezes_unconsumed_idx
  on public.profile_streak_freezes (profile_id, earned_at)
  where consumed_at is null;

alter table public.profile_streak_freezes enable row level security;
alter table public.profile_streak_freezes force row level security;
revoke all on public.profile_streak_freezes from anon, authenticated;

comment on table public.profile_streak_freezes is
  'Ledger of earned/consumed streak freezes (one row per freeze; balance = count where consumed_at is null). Service-role API only — see the header comment for the streak_leaderboard / fitfo_score_weeks* totals-exclusion follow-up this migration deliberately does not do.';
comment on column public.profile_streak_freezes.earned_reason is
  'How this freeze was granted: streak_milestone (auto, every N-day milestone), grant (admin/support), signup (welcome bonus).';
comment on column public.profile_streak_freezes.consumed_at is
  'When this freeze was spent. Null while unconsumed / available.';
comment on column public.profile_streak_freezes.consumed_for_local_date is
  'The missed local day this freeze was spent to backfill. Null while unconsumed. Partial-unique with profile_id so a date can only ever be covered by one freeze.';
