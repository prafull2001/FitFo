-- Split the daily check-in into Morning + Nightly. Same `daily_checkins`
-- row per (client_id, date); two timestamps mark which phase has been
-- submitted.
--
-- Rationale: rating sleep + your whole day in one form at one point in
-- the day is confusing. Morning captures waking state (sleep, mood,
-- energy on wake, soreness). Nightly captures the day's results
-- (workout, nutrition, stress, day-tags, water, steps, notes).
--
-- workout_completed was previously required by the log edge function but
-- is nullable at the DB level. After this migration the log function will
-- require it only on nightly submits.

alter table daily_checkins
  add column if not exists morning_completed_at timestamptz,
  add column if not exists nightly_completed_at timestamptz;

create index if not exists idx_daily_checkins_morning_completed
  on daily_checkins (client_id, morning_completed_at desc)
  where morning_completed_at is not null;

create index if not exists idx_daily_checkins_nightly_completed
  on daily_checkins (client_id, nightly_completed_at desc)
  where nightly_completed_at is not null;
