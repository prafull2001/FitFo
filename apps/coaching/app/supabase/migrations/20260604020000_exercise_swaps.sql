-- ============================================================================
-- Panel Loop R1 P0 #9, client-initiated exercise swap requests.
--
-- When a client opens today's workout and taps "swap this exercise" we record
-- a row here so the coach can review the substitution trail in the deep dive,
-- spot programs that aren't landing, and adjust next week. Distinct from the
-- existing `exercise_swaps` dictionary table (which holds the global swap
-- catalogue: barbell row -> dumbbell row etc.). This one is per-client per
-- session.
-- ============================================================================

create table if not exists exercise_swap_requests (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references clients(id) on delete cascade,
  session_id    uuid references workout_sessions(id) on delete set null,
  day           int,
  original_name text not null,
  new_name      text not null,
  created_at    timestamptz not null default now()
);

create index if not exists idx_exercise_swap_requests_client
  on exercise_swap_requests(client_id, created_at desc);
create index if not exists idx_exercise_swap_requests_session
  on exercise_swap_requests(session_id) where session_id is not null;

alter table exercise_swap_requests enable row level security;
-- Service-role only, same pattern as the rest of the app.
