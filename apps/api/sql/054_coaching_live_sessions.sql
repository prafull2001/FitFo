-- Live coaching calls.
--
-- A coach schedules a live (external join_url — Zoom/Meet/etc.; no native video
-- yet). Only members with an active entitlement for that coach can see/join it.
-- Members can submit questions for the coach to answer during/after the live.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_live_sessions (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid not null references public.coaching_coaches(id) on delete cascade,
  -- Optional: restrict a live to a specific offer's members. Null = all members.
  offer_id            uuid references public.coaching_offers(id) on delete set null,
  title               text not null,
  description         text,
  scheduled_start_at  timestamptz,
  scheduled_end_at    timestamptz,
  status              text not null default 'scheduled'
                        check (status in ('scheduled','live','ended','cancelled')),
  -- External meeting link (Zoom/Meet/etc.) and post-call replay link.
  join_url            text,
  replay_url          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists coaching_live_sessions_coach_idx
  on public.coaching_live_sessions (coach_id, scheduled_start_at desc);

create table if not exists public.coaching_live_questions (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.coaching_live_sessions(id) on delete cascade,
  client_id     uuid references public.coaching_clients(id) on delete set null,
  profile_id    uuid,
  body          text not null,
  answer_body   text,
  answered_at   timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists coaching_live_questions_session_idx
  on public.coaching_live_questions (session_id, created_at);

comment on table public.coaching_live_sessions is
  'Coach-scheduled live calls. Entitlement-gated for members; uses an external join_url (no native video).';
comment on table public.coaching_live_questions is
  'Member questions tied to a live session; the coach can answer (answer_body/answered_at).';
