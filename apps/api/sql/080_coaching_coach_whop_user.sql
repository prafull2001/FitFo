-- Whop identity for coaching coaches (idempotent, do not assume it exists).
--
-- The coach's Whop connected-account id (owner_user.id) is minted the first time
-- the coach opens chat and is used to enroll the coach into shared client rooms
-- (general/announcement/ask) and 1:1 DMs. Migration 049 first added this column;
-- this migration re-asserts it so environments that missed 049 still get it.
--
-- Safe to re-run.

alter table public.coaching_coaches
  add column if not exists whop_user_id text;

comment on column public.coaching_coaches.whop_user_id is
  'Whop user id (owner_user.id of the coach''s connected account). Used to mint embedded-chat access tokens and to seat the coach in shared client chat rooms. Null until the coach first opens chat.';
