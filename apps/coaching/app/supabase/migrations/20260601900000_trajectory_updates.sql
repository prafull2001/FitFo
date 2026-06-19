-- R27: adhoc trajectory updates outside the meeting_notes table.
--
-- meeting_notes.booking_id is NOT NULL UNIQUE so a real meeting is required
-- to log a trajectory there. Coaches need to update trajectory between
-- calls (e.g. after reviewing weekly logs). Separate table keeps
-- meeting_notes pure and lets me-cohort merge the most-recent signal from
-- either source per client.
--
-- Applied directly to prod via psql on 2026-06-01 before this file existed.
-- Idempotent.

create table if not exists trajectory_updates (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references clients(id) on delete cascade,
  coach_id    uuid references coaches(id) on delete set null,
  trajectory  text not null check (trajectory in ('on_track','wobbling','at_risk')),
  reason      text,
  source      text not null default 'cohort_inline',
  created_at  timestamptz not null default now()
);

create index if not exists trajectory_updates_client_idx
  on trajectory_updates(client_id, created_at desc);

alter table trajectory_updates enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'trajectory_updates'
      and policyname = 'trajectory_updates_service_only'
  ) then
    create policy "trajectory_updates_service_only"
      on trajectory_updates
      for all
      using (false)
      with check (false);
  end if;
end$$;
