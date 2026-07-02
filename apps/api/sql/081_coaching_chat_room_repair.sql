-- Repair shared coaching chat rooms that collapsed into one Whop conversation.
--
-- Whop keys a DM by its exact participant set, so shared rooms created without
-- a per-room placeholder member (whop_community_user_id) deduped into a single
-- channel (and could even collide with a client's 1:1 direct DM). Reset their
-- channel pointers; the next open lazily re-creates each room as a distinct
-- group DM seeded with [coach, placeholder, client].
--
-- Private 1:1 rooms are left untouched. Safe to re-run.

update public.coaching_chat_rooms
set whop_channel_id = null,
    whop_experience_id = null,
    whop_channel_type = 'dm',
    updated_at = now()
where client_id is null
  and archived_at is null
  and room_type in ('announcement', 'general', 'ask', 'community')
  and whop_community_user_id is null
  and whop_channel_id is not null;
