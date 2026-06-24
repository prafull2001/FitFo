-- Native FitFo coaching chat needs a persistent third participant for each
-- Whop group DM. It keeps the community distinct from a coach/client DM when
-- there is only one member in a coaching group.
--
-- Safe to re-run.

alter table public.coaching_chat_rooms
  add column if not exists whop_community_user_id text;

-- Backfill the temporary location used while migrating existing communities.
update public.coaching_chat_rooms
set whop_community_user_id = whop_experience_id,
    whop_experience_id = null
where room_type = 'community'
  and whop_channel_type = 'dm'
  and whop_community_user_id is null
  and whop_experience_id like 'user_%';

comment on column public.coaching_chat_rooms.whop_community_user_id is
  'Silent Whop user included in a community group DM so it remains separate from a 1:1 coach/client DM.';
