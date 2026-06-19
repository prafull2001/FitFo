-- ============================================================================
-- Structured event log.
--
-- One row per meaningful thing that happens in the funnel or the product:
-- a lead is created, a qualifier turn fires, a coach advances a lead, a
-- program is approved, a booking is attended.
--
-- Why a single events table when we already have lead_events,
-- program_generations, etc:
--   - those are domain-specific and cross-cut nothing
--   - this is the table you actually query when you want "what happened to
--     leads from instagram in May" or "show me funnel drop-off per coach"
--   - cheap to write to (single insert, never blocks the request) and easy
--     to drop fields on later
--
-- Naming convention for event names: `subject.action`
--   lead.created, lead.advanced, lead.converted
--   qualifier.started, qualifier.message, qualifier.completed
--   intake.completed
--   booking.created, booking.reminded, booking.attended, booking.no_show, booking.recovered
--   program.generated, program.approved, program.rejected
--   nutrition.generated, nutrition.approved
--   outreach.sent, outreach.skipped
--   sms.inbound, sms.outbound, sms.opt_in, sms.opt_out
--   push.subscribed, push.unsubscribed
--   automation.fired
--
-- Props is jsonb, channel, source, template_slug, utm, score, whatever the
-- caller wants to attach. Don't put PII in props that we wouldn't keep in the
-- parent row.
-- ============================================================================

create table if not exists events (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  lead_id      uuid references leads(id)    on delete set null,
  client_id    uuid references clients(id)  on delete set null,
  coach_id     uuid references coaches(id)  on delete set null,
  props        jsonb not null default '{}'::jsonb,
  occurred_at  timestamptz not null default now()
);

create index if not exists idx_events_name_occurred
  on events(name, occurred_at desc);
create index if not exists idx_events_lead
  on events(lead_id, occurred_at desc) where lead_id is not null;
create index if not exists idx_events_client
  on events(client_id, occurred_at desc) where client_id is not null;
create index if not exists idx_events_coach
  on events(coach_id, occurred_at desc) where coach_id is not null;
create index if not exists idx_events_occurred
  on events(occurred_at desc);

alter table events enable row level security;
-- Service-role only, same as everything else in this app.
