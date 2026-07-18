-- Free community global chat — Clash-of-Clans-style room for every FitFo user.
-- Distinct from per-coach `coaching_chat_messages` (paid hubs). One shared room.
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.community_chat_messages (
  id                uuid primary key default gen_random_uuid(),
  author_profile_id uuid not null,
  author_name       text not null,
  author_handle     text,
  author_avatar_url text,
  author_role       text not null default 'member'
                      check (author_role in ('member','creator','coach','staff','moderator')),
  body              text not null,
  status            text not null default 'visible'
                      check (status in ('visible','hidden','removed')),
  created_at        timestamptz not null default now()
);

create index if not exists community_chat_messages_recent_idx
  on public.community_chat_messages (created_at desc)
  where status = 'visible';

create index if not exists community_chat_messages_author_idx
  on public.community_chat_messages (author_profile_id, created_at desc);

alter table public.community_chat_messages enable row level security;
alter table public.community_chat_messages force row level security;
revoke all on public.community_chat_messages from anon, authenticated;

comment on table public.community_chat_messages is
  'Global free-community chat (one room). Service-role API only; not coaching chat.';
