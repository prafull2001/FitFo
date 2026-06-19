-- Loop R10: per-call meeting notes for 1-on-1, discovery, onboarding,
-- upsell-call bookings. Monthly review (R3) is the longer reflection
-- cadence; this is the per-call working memory: what they said, what
-- they committed to, what to open the next call with.
--
-- One row per booking. Upsert keyed on booking_id so re-saves overwrite.
-- Action items are jsonb arrays of { text, done } shapes, kept simple
-- on purpose; the value is the conversation, the structure is the recall.

create table if not exists meeting_notes (
  id                     uuid primary key default gen_random_uuid(),
  booking_id             uuid not null unique references bookings(id) on delete cascade,
  client_id              uuid references clients(id) on delete set null,
  lead_id                uuid references leads(id) on delete set null,
  coach_id               uuid references coaches(id) on delete set null,
  kind                   text,  -- mirrors bookings.kind for fast filtering
  summary                text,  -- what we talked about
  key_wins               text,  -- what's working for them
  challenges             text,  -- what came up as a problem
  action_items_client    jsonb not null default '[]'::jsonb, -- [{text, done}]
  action_items_coach     jsonb not null default '[]'::jsonb, -- [{text, done}]
  next_call_focus        text,  -- what to open with next time
  duration_minutes       int,

  -- Loop R10b review (Mike): trajectory chip for early-warning churn signal.
  -- Three states: 'on_track' / 'wobbling' / 'at_risk'. Aggregated on the
  -- Cohort row as a red-dot count so the coach sees risk before it
  -- becomes "they cancelled."
  trajectory             text check (trajectory in ('on_track','wobbling','at_risk')),

  -- Loop R10b review (Jordan): discovery + upsell calls are sales moments.
  -- One form is fine for the spine; these fields are the sales-motion
  -- artifact that lets you compute close rate, objection mix, won-by-tier.
  -- Only populated for kind in ('discovery','upsell_call').
  outcome                text check (outcome in ('booked_next','closed_won','closed_lost','no_show','rescheduled')),
  objections             text[] default '{}'::text[],  -- ['price','time','spouse','trust','timing','fit']
  price_quoted_cents     int,
  follow_up_at           timestamptz,

  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists meeting_notes_client_idx on meeting_notes(client_id, created_at desc);
create index if not exists meeting_notes_lead_idx   on meeting_notes(lead_id,   created_at desc);
create index if not exists meeting_notes_coach_idx  on meeting_notes(coach_id,  created_at desc);

alter table meeting_notes enable row level security;
-- Coach service role writes (admin endpoint uses service role). Clients
-- never read these. No anon access.
create policy "meeting_notes_service_only"
  on meeting_notes
  for all
  using (false)
  with check (false);
