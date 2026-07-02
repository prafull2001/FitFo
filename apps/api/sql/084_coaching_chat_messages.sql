-- Native FitFo chat messages — replaces Whop-hosted chat history.
--
-- One row per message in a coach's chat surface:
--   shared rooms  (announcement / general / ask): client_id is null
--   direct thread (coach <-> one client):         client_id is that client
-- The sender is either the coach (sender_is_coach = true) or one of their
-- clients (sender_client_id). Media lives in Supabase Storage; a message
-- carries its public URL. Old Whop message history is not migrated.

create table if not exists public.coaching_chat_messages (
  id               uuid primary key default gen_random_uuid(),
  coach_id         uuid not null references public.coaching_coaches(id) on delete cascade,
  chat_kind        text not null check (chat_kind in ('announcement', 'general', 'ask', 'direct')),
  client_id        uuid references public.coaching_clients(id) on delete cascade,
  sender_is_coach  boolean not null default false,
  sender_client_id uuid references public.coaching_clients(id) on delete cascade,
  content          text not null default '',
  media_url        text,
  media_type       text,
  media_filename   text,
  created_at       timestamptz not null default now(),
  constraint coaching_chat_messages_direct_needs_client
    check (chat_kind <> 'direct' or client_id is not null),
  constraint coaching_chat_messages_sender_known
    check (sender_is_coach or sender_client_id is not null)
);

create index if not exists idx_coaching_chat_messages_thread
  on public.coaching_chat_messages (coach_id, chat_kind, client_id, created_at desc);

alter table public.coaching_chat_messages enable row level security;
alter table public.coaching_chat_messages force row level security;
revoke all on public.coaching_chat_messages from anon, authenticated;

comment on table public.coaching_chat_messages is
  'Native coaching chat messages (Supabase-backed; replaced Whop chat). client_id null = shared room, set = direct thread.';
