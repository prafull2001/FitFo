-- Scheduled 1:1 coach <-> client video calls.
--
-- Distinct from the two call models we already have:
--   * coaching_live_sessions   -> broadcast lives to a whole cohort/app
--   * coaching_private_calls   -> instant 1:1 Agora ring, happening right now
--
-- This table is the appointment: a coach books a future time with one client.
-- When `requires_approval` is true the row starts `pending` and only becomes
-- `confirmed` once the client accepts. When it is false the coach's booking is
-- immediate and the client is simply notified.
--
-- At call time the coach hits start, which spins up a real
-- `coaching_private_calls` row and stores its id in `private_call_id`, so the
-- existing Agora signaling/join path is reused unchanged.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_scheduled_calls (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id           uuid not null references public.coaching_clients(id) on delete cascade,
  -- Denormalized so client-side lookups never need to join through the roster.
  client_profile_id   uuid not null,
  title               text not null default 'Coaching call',
  note                text,
  scheduled_start_at  timestamptz not null,
  duration_minutes    integer not null default 30
                        check (duration_minutes between 5 and 480),
  -- True when the coach asked the client to confirm before it is locked in.
  requires_approval   boolean not null default false,
  status              text not null default 'confirmed'
                        check (status in (
                          'pending', 'confirmed', 'declined', 'cancelled', 'completed'
                        )),
  media_mode          text not null default 'video'
                        check (media_mode in ('video', 'audio')),
  -- Set when the client accepts or declines a pending call.
  responded_at        timestamptz,
  decline_reason      text,
  -- The live Agora call spawned from this appointment, once started.
  private_call_id     uuid references public.coaching_private_calls(id) on delete set null,
  started_at          timestamptz,
  completed_at        timestamptz,
  cancelled_at        timestamptz,
  cancelled_by        text check (cancelled_by is null or cancelled_by in ('coach', 'client', 'system')),
  created_by          text not null default 'coach'
                        check (created_by in ('coach', 'client')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Coach schedule screen: "what is on my calendar", newest window first.
create index if not exists coaching_scheduled_calls_coach_start_idx
  on public.coaching_scheduled_calls (coach_id, scheduled_start_at);

-- Client hub: "my upcoming calls" / "anything waiting on me".
create index if not exists coaching_scheduled_calls_profile_start_idx
  on public.coaching_scheduled_calls (client_profile_id, scheduled_start_at);

-- Hot path for both sides: only live rows.
create index if not exists coaching_scheduled_calls_open_idx
  on public.coaching_scheduled_calls (coach_id, scheduled_start_at)
  where status in ('pending', 'confirmed');

create index if not exists coaching_scheduled_calls_client_open_idx
  on public.coaching_scheduled_calls (client_id, scheduled_start_at)
  where status in ('pending', 'confirmed');

-- Service-role only, same posture as coaching_private_calls. All access is
-- through the API, which authorizes by coach token or profile JWT.
alter table public.coaching_scheduled_calls enable row level security;
alter table public.coaching_scheduled_calls force row level security;
revoke all on public.coaching_scheduled_calls from anon, authenticated;

comment on table public.coaching_scheduled_calls is
  'Coach-booked future 1:1 calls with a single client. Becomes a coaching_private_calls row when started.';
comment on column public.coaching_scheduled_calls.requires_approval is
  'True when the coach asked the client to confirm. Row starts pending and needs an accept before it is confirmed.';
comment on column public.coaching_scheduled_calls.private_call_id is
  'The coaching_private_calls row spawned when the coach starts this appointment. Null until then.';
