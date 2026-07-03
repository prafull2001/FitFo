-- Track when a coach last opened a client's direct thread so unread badges
-- clear after viewing (native coaching_chat_messages has no per-message read_at).

create table if not exists public.coaching_chat_thread_reads (
  coach_id   uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id  uuid not null references public.coaching_clients(id) on delete cascade,
  read_at    timestamptz not null default now(),
  primary key (coach_id, client_id)
);

create index if not exists idx_coaching_chat_thread_reads_coach
  on public.coaching_chat_thread_reads (coach_id, read_at desc);

alter table public.coaching_chat_thread_reads enable row level security;
alter table public.coaching_chat_thread_reads force row level security;
revoke all on public.coaching_chat_thread_reads from anon, authenticated;

comment on table public.coaching_chat_thread_reads is
  'Coach last-viewed timestamp for each 1:1 direct thread; used for DM unread badges.';
