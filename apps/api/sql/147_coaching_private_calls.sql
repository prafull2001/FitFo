-- Instant 1:1 coach ↔ client Agora calls (not livestreams).
-- Coach starts; client answers/declines. Signaling is app-owned; media is Agora.

create table if not exists public.coaching_private_calls (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id uuid not null references public.coaching_clients(id) on delete cascade,
  client_profile_id uuid not null,
  channel_id text not null,
  status text not null default 'ringing'
    check (status in ('ringing', 'active', 'ended', 'declined', 'missed', 'canceled')),
  initiated_by text not null default 'coach',
  media_mode text not null default 'video'
    check (media_mode in ('video', 'audio')),
  ringing_started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  ended_by text check (ended_by is null or ended_by in ('coach', 'client', 'system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists coaching_private_calls_one_open_per_pair
  on public.coaching_private_calls (coach_id, client_id)
  where status in ('ringing', 'active');

create index if not exists coaching_private_calls_client_profile_open_idx
  on public.coaching_private_calls (client_profile_id)
  where status in ('ringing', 'active');

create index if not exists coaching_private_calls_coach_open_idx
  on public.coaching_private_calls (coach_id)
  where status in ('ringing', 'active');

alter table public.coaching_private_calls enable row level security;
alter table public.coaching_private_calls force row level security;
revoke all on public.coaching_private_calls from anon, authenticated;

comment on table public.coaching_private_calls is
  'Instant private 1:1 coach↔client Agora calls. Separate from coaching_live_sessions (broadcast).';
