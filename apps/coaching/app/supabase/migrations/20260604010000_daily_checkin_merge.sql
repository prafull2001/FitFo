-- Collapse duplicate daily check-ins (2026-06-04).
--
-- The Today tab was rendering two cards both labeled "Daily check-in":
--   - DailyCheckinCard (canonical, posts to daily_checkins via /log)
--   - QuickVitalsCard (later add, posts to quick_vitals via /quick-vitals-log)
--
-- Merging water_oz + daily_steps from quick_vitals into daily_checkins so
-- one card captures everything. quick_vitals table + endpoint stay in place
-- so historical data isn't lost; just no longer written to from the SPA.

alter table daily_checkins
  add column if not exists water_oz smallint,
  add column if not exists daily_steps integer;
