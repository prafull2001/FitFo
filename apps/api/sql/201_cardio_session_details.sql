-- Rich cardio session details from the new in-app tracker.
-- metrics: jsonb blob — active_seconds, avg_pace_sec + pace_unit, splits,
--          elevation_gain_m, stroke_rate_spm (rowing), goal_min, gps flag.
-- route:   downsampled GPS trace as [[lat, lng], ...] (<= ~600 points).
-- Safe to re-run.

alter table public.user_cardio_logs
  add column if not exists metrics jsonb,
  add column if not exists route jsonb;

comment on column public.user_cardio_logs.metrics is
  'Cardio session detail blob from the mobile tracker (splits, pace, stroke rate, elevation).';
comment on column public.user_cardio_logs.route is
  'Downsampled GPS route as [[lat, lng], ...] for GPS-tracked sessions.';

-- Coaching clients log prescribed cardio into coaching_cardio_logs; the
-- table already has distance/distance_unit/intensity/calories/avg_hr from
-- 036 — add the same detail blobs there.
alter table public.coaching_cardio_logs
  add column if not exists metrics jsonb,
  add column if not exists route jsonb;

comment on column public.coaching_cardio_logs.metrics is
  'Cardio session detail blob from the mobile tracker (splits, pace, stroke rate, elevation).';
comment on column public.coaching_cardio_logs.route is
  'Downsampled GPS route as [[lat, lng], ...] for GPS-tracked sessions.';
