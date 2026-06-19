-- Scale indexes for 500+ member load.
--
-- Added after a real-volume pressure test (500 synthetic clients, 300k
-- workout_logs, 30k daily_checkins seeded into prod, EXPLAIN ANALYZE'd, then
-- removed). Measured before/after at that volume:
--   - single-client progression query (program-progress cron): 117ms -> 0.65ms
--   - coach dashboard roster query (me-cohort):                 525ms -> 19ms
--   - roster last-activity query (me-cohort):                    79ms -> 19ms
--
-- These were applied to prod directly via CREATE INDEX CONCURRENTLY; this file
-- records them so the schema history matches the live database. IF NOT EXISTS
-- makes re-running a no-op.

-- 1. The biggest gap. workout_logs is the largest table; 5 hot read paths filter
--    client_id + a created_at range with completed=true (program-progress,
--    weekly-flag-engine, me-cohort, me-client, pr-check). No prior index served it.
create index concurrently if not exists idx_workout_logs_client_created
  on public.workout_logs (client_id, created_at)
  where completed = true;

-- 2. me-cohort "last activity" sorts the whole roster's check-ins by submitted_at.
create index concurrently if not exists idx_daily_checkins_submitted
  on public.daily_checkins (submitted_at desc)
  where submitted_at is not null;

-- 3. The Monday coach queue reads pending program-change suggestions newest-first.
create index concurrently if not exists idx_pcs_status_created
  on public.program_change_suggestions (status, created_at desc)
  where status = 'pending';

-- 4. The cohort-wins panel reads recent non-hidden posts by type.
create index concurrently if not exists idx_posts_type_created
  on public.community_posts (post_type, created_at desc)
  where hidden = false;
