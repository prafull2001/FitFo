-- Track when the coach's personal welcome DM was sent (auto on join).

alter table public.coaching_clients
  add column if not exists coach_welcome_sent_at timestamptz;

comment on column public.coaching_clients.coach_welcome_sent_at is
  'When the coach auto-welcome DM was sent to this client in their direct chat.';

create index if not exists coaching_clients_welcome_pending_idx
  on public.coaching_clients (coach_id, created_at desc)
  where coach_welcome_sent_at is null;
