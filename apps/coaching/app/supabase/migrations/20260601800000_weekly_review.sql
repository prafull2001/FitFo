-- R26: weekly coach-review timestamp on clients.
--
-- The bread-and-butter coaching motion is the weekly read-logs-and-reply
-- cycle. WeeklyReviewQueue on Coach Today reads last_coach_review_at and
-- sorts paid clients ascending so the oldest review surfaces first.
--
-- Applied directly to prod via psql on 2026-06-01 before this file existed.
-- Idempotent so re-running on a fresh environment is safe.

alter table clients
  add column if not exists last_coach_review_at timestamptz,
  add column if not exists last_coach_review_note text;

create index if not exists clients_last_coach_review_idx
  on clients(last_coach_review_at)
  where last_coach_review_at is not null;
