-- Program-generation schedule (3-hour delay).
--
-- intake-quiz used to call program-generate synchronously the moment the
-- client finished the quiz. That made the program drop instantly into the
-- app, which (a) felt cheap to the client ("oh, this is just a robot") and
-- (b) skipped the coach review window. We now stage the generation for
-- ~3 hours after intake completion and let a tick function pick it up.
--
-- New columns on clients:
--   program_generation_scheduled_at , when the tick should fire
--   program_generation_state        , none | scheduled | generating |
--                                       applied | failed
--
-- The partial index keeps the tick query cheap even as the clients table
-- grows: we only ever query rows in the 'scheduled' state with a due
-- timestamp, so the index covers just those.
--
-- Also adds intake_responses.requested_start_date so the SPA can let the
-- client pick the Monday their program should kick off. The tick function
-- applies it when creating the client_cycle (used as cycle start_date,
-- falling back to today if null or in the past).

alter table clients
  add column if not exists program_generation_scheduled_at timestamptz,
  add column if not exists program_generation_state text default 'none'
    check (program_generation_state in ('none', 'scheduled', 'generating', 'applied', 'failed'));

-- Partial index: only rows the tick will actually scan.
create index if not exists idx_clients_program_generation_due
  on clients (program_generation_scheduled_at, program_generation_state)
  where program_generation_state = 'scheduled';

-- requested_start_date on the intake row. Date type (not timestamptz) because
-- the SPA collects a calendar day; the tick rounds-to/snaps-to-Monday in app
-- code when building the cycle.
alter table intake_responses
  add column if not exists requested_start_date date;

comment on column clients.program_generation_scheduled_at is
  'Fix A: when program-generate-tick should fire program-generate for this client (set ~3h after intake completes).';
comment on column clients.program_generation_state is
  'Fix A: lifecycle of the scheduled program generation. none → scheduled → generating → applied|failed.';
comment on column intake_responses.requested_start_date is
  'Fix B: the date the client asked for their program to start. Applied by program-generate-tick when creating the client_cycle.';
