-- Ops: Annastasia Dell (@annastasiadell)
-- user_id: 3024d45c-ee11-4750-b31c-e384d046a0d6
-- client_id: a99603c9-0f96-4d92-b772-0605a92fa1e1
-- program_id: 163828ce-f79a-4c64-8802-18380de2ff88 (start_date 2026-07-16)
--
-- Issue: Week 2 Training plan showed Upper B / Lower B complete, Upper A / Lower A
-- incomplete. History had Upper A (Thu Jul 23) + Lower A (Fri Jul 24). Wrong B rows
-- were heal inserts on 2026-07-25 (null started_at/duration) from week-1 B titles
-- attributed to current_week after rollover.
--
-- Applied 2026-07-29 via service role:
--   DELETE week-2 Upper B / Lower B heal rows
--   INSERT week-2 Upper A / Lower A from completed_workouts
--   INSERT week-1 Upper B / Lower B from completed_workouts (missing sessions)
--
-- Streak uses completed_workouts (already correct); no streak restore needed.
-- Product fix: heal matches by completion date → program week (not always current_week).

-- ── Inspect ─────────────────────────────────────────────────────────────────
select id, title, completed_at, started_at
from public.completed_workouts
where user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
  and completed_at > '2026-07-15'
order by completed_at desc;

select id, day, completed_at, duration_min, notes
from public.coaching_workout_sessions
where client_id = 'a99603c9-0f96-4d92-b772-0605a92fa1e1'
order by completed_at asc nulls last;

-- ── Fix (already applied; kept for audit / re-run safety) ───────────────────
-- delete from public.coaching_workout_sessions
-- where id in (
--   'f3ed4293-4bd5-46da-b50c-bcae782dd2ae',  -- week 2 Upper B heal
--   '1ed2343f-9e7c-4122-b2c7-8788c60b539f'   -- week 2 Lower B heal
-- );

-- insert into public.coaching_workout_sessions
--   (client_id, day, started_at, completed_at, duration_min, notes)
-- values
--   ('a99603c9-0f96-4d92-b772-0605a92fa1e1', 1,
--    '2026-07-23T16:41:07.981+00:00', '2026-07-23T19:06:53.744+00:00', 146,
--    '{"week": 2, "day": 1, "name": "Upper A", "program_id": "163828ce-f79a-4c64-8802-18380de2ff88"}'),
--   ('a99603c9-0f96-4d92-b772-0605a92fa1e1', 2,
--    '2026-07-24T18:31:00.941+00:00', '2026-07-24T21:05:25.569+00:00', 154,
--    '{"week": 2, "day": 2, "name": "Lower A", "program_id": "163828ce-f79a-4c64-8802-18380de2ff88"}'),
--   ('a99603c9-0f96-4d92-b772-0605a92fa1e1', 3,
--    '2026-07-20T15:47:55.469+00:00', '2026-07-20T17:36:16.452+00:00', 108,
--    '{"week": 1, "day": 3, "name": "Upper B", "program_id": "163828ce-f79a-4c64-8802-18380de2ff88"}'),
--   ('a99603c9-0f96-4d92-b772-0605a92fa1e1', 4,
--    '2026-07-22T02:10:00+00:00', '2026-07-22T04:10:00+00:00', 120,
--    '{"week": 1, "day": 4, "name": "Lower B", "program_id": "163828ce-f79a-4c64-8802-18380de2ff88"}');
