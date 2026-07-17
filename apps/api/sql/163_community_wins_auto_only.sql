-- Wins is celebration-only: auto posts from workouts (PRs / volume / streaks).
-- Members cannot freeform-post; staff can still pin announcements if needed.

update public.community_channels
set
  is_read_only = true,
  description = 'Auto-celebrates PRs, volume bests, and streak milestones.'
where key = 'wins';
