-- Remove fake community seed posts/events so the feed is only live content.
-- Keeps staff product pins: seed_welcome, seed_wod.
-- Safe to re-run.

delete from public.community_posts
where seed_key in (
  'seed_general_1',
  'seed_win_1',
  'seed_q_1',
  'seed_q_1_answer',
  'seed_creator_1',
  'seed_weekly_prompt'
);

delete from public.community_events
where seed_key = 'seed_event_1'
   or title = 'Building Your First Real Program — Live Q&A';

-- WOD card: keep startable focus; drop fake volume so stats aren't invented.
update public.community_posts
set workout_summary = jsonb_build_object(
  'title', coalesce(workout_summary->>'title', 'Full body strength'),
  'duration_min', coalesce((workout_summary->>'duration_min')::int, 45),
  'focus', 'full_body'
)
where seed_key = 'seed_wod';
