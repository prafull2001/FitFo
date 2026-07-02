-- Public (free) coach livestreams.
--
-- Adds an is_public flag to coaching_live_sessions. A public live is joinable by
-- any logged-in FitFo member without a coaching entitlement (the free public
-- coaching calls hosted by e.g. Jacob & Nuno). Non-public lives stay
-- entitlement-gated exactly as before. Safe to re-run.

alter table public.coaching_live_sessions
  add column if not exists is_public boolean not null default false;

-- Fast lookup of "what public lives are on air right now" across all coaches.
create index if not exists coaching_live_sessions_public_live_idx
  on public.coaching_live_sessions (status, started_at desc)
  where is_public = true;

comment on column public.coaching_live_sessions.is_public is
  'When true, any logged-in member can join/chat without a coaching entitlement (free public coaching call).';
