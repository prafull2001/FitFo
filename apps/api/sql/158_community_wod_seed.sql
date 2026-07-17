-- Point the free-community General pin at a single Workout of the Day people can react to.
-- Safe to re-run.

update public.community_posts
set
  kind = 'workout',
  body = 'Workout of the day. Hit it, then tap 🔥 so the community sees who’s training.',
  pinned = true,
  workout_summary = jsonb_build_object(
    'title', 'Full body strength',
    'duration_min', 45,
    'focus', 'full_body'
  ),
  seed_key = 'seed_wod',
  created_at = now() - interval '90 minutes'
where seed_key in ('seed_weekly_prompt', 'seed_wod');

insert into public.community_posts
  (channel_id, kind, body, author_name, author_handle, author_role, is_staff, pinned, status,
   workout_summary, seed_key, created_at)
select
  c.id,
  'workout',
  'Workout of the day. Hit it, then tap 🔥 so the community sees who’s training.',
  'FitFo Team',
  'fitfo',
  'staff',
  true,
  true,
  'open',
  jsonb_build_object(
    'title', 'Full body strength',
    'duration_min', 45,
    'focus', 'full_body'
  ),
  'seed_wod',
  now() - interval '90 minutes'
from public.community_channels c
where c.key = 'general'
  and not exists (
    select 1 from public.community_posts p where p.seed_key = 'seed_wod'
  );
