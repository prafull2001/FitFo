-- Adds "workout_together" as a friend_challenges type so train-together invites
-- persist as trackable records (who invited you, for what) instead of being a
-- fire-and-forget push notification with no record on either side.

alter table public.friend_challenges drop constraint if exists friend_challenges_type_check;

alter table public.friend_challenges add constraint friend_challenges_type_check check (
  challenge_type in (
    'workout_count_week',
    'exercise_pr_percent',
    'exercise_weight',
    'workout_together'
  )
);
