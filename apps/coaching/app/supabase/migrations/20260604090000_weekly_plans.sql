-- Weekly planning quiz (Fix C).
--
-- A short Sunday-night form where the client tells the coach what their
-- next week looks like, which days they can't train, which days have a
-- diet constraint (work travel / wedding / event), and any free-text notes.
-- The coach surface lights up an "incoming_weekly_plans" feed so they can
-- adjust programming before the week kicks off.
--
-- One row per (client_id, week_start). Upsert semantics so a client can
-- revise their plan during the week if something changes.

create table if not exists weekly_plans (
  id                         uuid primary key default gen_random_uuid(),
  client_id                  uuid not null references clients(id) on delete cascade,
  week_start                 date not null,
  -- JSON arrays of weekday names ('mon','tue',...) the client flagged.
  -- Keeping these as jsonb (not text[]) so the SPA can store richer shapes
  -- later, e.g. {day:'wed', reason:'travel'}, without a schema change.
  days_unavailable_training  jsonb not null default '[]'::jsonb,
  days_diet_constraint       jsonb not null default '[]'::jsonb,
  diet_notes                 text,
  week_notes                 text,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  unique (client_id, week_start)
);

create index if not exists idx_weekly_plans_client_week
  on weekly_plans (client_id, week_start desc);

-- Touch updated_at on upsert so the coach surface can sort by most-recent.
create or replace function weekly_plans_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_weekly_plans_touch on weekly_plans;
create trigger trg_weekly_plans_touch
  before update on weekly_plans
  for each row execute function weekly_plans_touch_updated_at();

alter table weekly_plans enable row level security;

-- Service-role writes/reads it. Clients hit it via the
-- weekly-plan-submit edge function (which uses service role under the hood
-- and the client token to authorize). No anon-role access by design, there
-- is no PostgREST surface for this table.
drop policy if exists weekly_plans_service_all on weekly_plans;
create policy weekly_plans_service_all
  on weekly_plans
  for all
  to service_role
  using (true)
  with check (true);

comment on table weekly_plans is
  'Fix C: client weekly planning quiz, days unavailable to train, days with diet constraints, free-text notes. One row per (client_id, week_start).';
