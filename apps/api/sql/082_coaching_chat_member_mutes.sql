-- Coach-issued timed mutes for members in shared coaching chat channels.
-- A muted client cannot post in the coach's group channels (general/ask);
-- announcements are already read-only and the private direct thread stays open.
-- muted_until null = muted forever (until the coach unmutes).

create table if not exists public.coaching_chat_member_mutes (
  coach_id    uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id   uuid not null references public.coaching_clients(id) on delete cascade,
  muted_until timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (coach_id, client_id)
);

alter table public.coaching_chat_member_mutes enable row level security;
alter table public.coaching_chat_member_mutes force row level security;
revoke all on public.coaching_chat_member_mutes from anon, authenticated;

comment on table public.coaching_chat_member_mutes is
  'Coach moderation: timed posting mutes for clients in shared coaching chat channels. muted_until null = indefinite.';
