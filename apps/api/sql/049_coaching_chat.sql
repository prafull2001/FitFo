-- Coaching chat (Whop embedded chat) — Whop identity + rooms.
--
-- Chat is delivered by Whop's embedded components. FitFo is a single Whop
-- company (WHOP_COMPANY_ID); each coach (and later each client) is enrolled as
-- a Whop connected account so we can mint per-user access tokens. A "room" is a
-- Whop Chat experience whose channel id (chat_feed_...) we render in the UI.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- 1) Whop user id for coaches (the connected-account owner_user.id).
alter table public.coaching_coaches
  add column if not exists whop_user_id text;

comment on column public.coaching_coaches.whop_user_id is
  'Whop user id (owner_user.id of the coach''s connected account). Used to mint embedded-chat access tokens. Null until the coach first opens chat.';

-- 2) Chat rooms a coach has created. One row per Whop Chat experience/channel.
create table if not exists public.coaching_chat_rooms (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid not null references public.coaching_coaches(id) on delete cascade,
  -- Optional 1:1 target. Null for group/community/announcement rooms.
  client_id           uuid references public.coaching_clients(id) on delete set null,
  name                text not null default 'Chat',
  -- How the room is used in product terms.
  room_type           text not null default 'group'
                        check (room_type in ('group','community','announcement','private')),
  -- Underlying Whop chat resource type.
  whop_channel_type   text not null default 'channel'
                        check (whop_channel_type in ('channel','dm','support')),
  -- Whop identifiers. channel_id is what the ChatElement renders (chat_feed_...).
  whop_experience_id  text,
  whop_channel_id     text,
  archived_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- A coach's rooms, newest first.
create index if not exists coaching_chat_rooms_coach_idx
  on public.coaching_chat_rooms (coach_id, created_at desc);

-- Idempotency: one room row per Whop channel / experience.
create unique index if not exists coaching_chat_rooms_channel_uidx
  on public.coaching_chat_rooms (whop_channel_id)
  where whop_channel_id is not null;
create unique index if not exists coaching_chat_rooms_experience_uidx
  on public.coaching_chat_rooms (whop_experience_id)
  where whop_experience_id is not null;

comment on table public.coaching_chat_rooms is
  'Whop-backed chat rooms a coach has created. whop_channel_id (chat_feed_...) is rendered by the embedded ChatElement on web and mobile.';
