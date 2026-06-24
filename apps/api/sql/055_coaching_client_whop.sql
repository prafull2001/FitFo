-- Whop identity for coaching clients.
--
-- Mirrors coaching_coaches.whop_user_id (migration 049). Each client we want in
-- the member community / direct chat is enrolled as a Whop connected account so
-- we can mint per-user embedded-chat access tokens. Null until the client first
-- opens chat.
--
-- Safe to re-run.

alter table public.coaching_clients
  add column if not exists whop_user_id text;

comment on column public.coaching_clients.whop_user_id is
  'Whop user id (owner_user.id of the client''s connected account). Used to mint embedded-chat access tokens for the member community + direct coach chat.';
