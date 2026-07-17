-- Make the Workout of the Day card startable (focus → Quick Start full_body).
-- Safe to re-run.

update public.community_posts
set workout_summary = coalesce(workout_summary, '{}'::jsonb)
  || jsonb_build_object(
    'title', coalesce(workout_summary->>'title', 'Full body strength'),
    'duration_min', coalesce((workout_summary->>'duration_min')::int, 45),
    'volume', coalesce((workout_summary->>'volume')::int, 12400),
    'focus', 'full_body'
  )
where seed_key = 'seed_wod';
