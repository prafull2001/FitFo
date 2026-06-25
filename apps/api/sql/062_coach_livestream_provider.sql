-- Native coach livestreaming.
--
-- Extends the existing coaching_live_sessions table from scheduled external
-- links into provider-backed host/audience live rooms. Safe to re-run.

create extension if not exists pgcrypto;

alter table public.coaching_live_sessions
  add column if not exists provider text not null default 'agora',
  add column if not exists provider_channel_id text,
  add column if not exists started_at timestamptz,
  add column if not exists ended_at timestamptz,
  add column if not exists recording_url text;

do $$
begin
  alter table public.coaching_live_sessions
    add constraint coaching_live_sessions_provider_check
    check (provider in ('agora', 'livekit'));
exception
  when duplicate_object then null;
end $$;

create index if not exists coaching_live_sessions_current_idx
  on public.coaching_live_sessions (coach_id, status, started_at desc);

create table if not exists public.coaching_live_attendees (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.coaching_live_sessions(id) on delete cascade,
  user_id     uuid,
  coach_id    uuid references public.coaching_coaches(id) on delete cascade,
  role        text not null check (role in ('host','audience')),
  joined_at   timestamptz not null default now(),
  left_at     timestamptz
);

create index if not exists coaching_live_attendees_session_idx
  on public.coaching_live_attendees (session_id, joined_at desc);

create index if not exists coaching_live_attendees_user_idx
  on public.coaching_live_attendees (user_id, session_id)
  where user_id is not null;

create table if not exists public.coaching_live_chat_messages (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.coaching_live_sessions(id) on delete cascade,
  user_id       uuid,
  coach_id      uuid references public.coaching_coaches(id) on delete set null,
  sender_role   text not null check (sender_role in ('coach','audience','admin')),
  display_name  text,
  message       text not null,
  message_type  text not null default 'message' check (message_type in ('message','reaction')),
  deleted_at    timestamptz,
  deleted_by    uuid,
  reported_at   timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists coaching_live_chat_messages_session_idx
  on public.coaching_live_chat_messages (session_id, created_at);

comment on column public.coaching_live_sessions.provider is
  'Live video provider for native coach livestream rooms. MVP uses agora.';
comment on column public.coaching_live_sessions.provider_channel_id is
  'Provider room/channel name used to join the live stream.';
comment on table public.coaching_live_attendees is
  'Join/leave records for coach livestream hosts and audience members.';
comment on table public.coaching_live_chat_messages is
  'Entitlement-gated live chat messages tied to a coach livestream session.';
