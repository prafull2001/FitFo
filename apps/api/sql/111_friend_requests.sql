-- Friend requests: invite must be accepted before a friend link is created.

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  from_user_id uuid not null references public.profiles (id) on delete cascade,
  to_user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default timezone('utc', now()),
  responded_at timestamptz,
  constraint friend_requests_no_self check (from_user_id <> to_user_id),
  constraint friend_requests_unique_pair unique (from_user_id, to_user_id)
);

create index if not exists friend_requests_to_user_pending_idx
  on public.friend_requests (to_user_id, created_at desc)
  where status = 'pending';

create index if not exists friend_requests_from_user_pending_idx
  on public.friend_requests (from_user_id, created_at desc)
  where status = 'pending';

alter table public.friend_requests enable row level security;

comment on table public.friend_requests is
  'Pending friend invites. Accepted requests create mutual rows in user_friends.';
