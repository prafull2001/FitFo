-- 228: Challenge of the week — Jacob only, realistic personal goal, 7-day window.
-- Converts the old month-long "One Million Pound" seed into this week's challenge.
-- Also safe to re-run after deploying admin "Drop weekly challenge".

begin;

update public.challenges
set
  title = '4 Workouts This Week',
  description = 'Show up four times before the week ends. Log any completed workout. That is the whole challenge.',
  cover_emoji = '🔥',
  logic_mode = 'competitive_race',
  metric_type = 'workout_count',
  target_exercises = '[]'::jsonb,
  target_value = 4,
  is_featured = true,
  is_official = true,
  sort_weight = 100,
  scope = 'macro_public',
  join_policy = 'open',
  start_at = date_trunc('day', now()),
  end_at = date_trunc('day', now()) + interval '7 days',
  status = 'active',
  completed_at = null,
  winner_user_id = null,
  group_progress = 0
where seed_key = 'public_million_pound_month';

commit;
