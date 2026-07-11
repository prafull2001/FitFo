-- Program message notes — cached LLM extraction of the program- and
-- nutrition-relevant asks a client made in chat since the coach last built or
-- edited their program. Surfaced as a passive "From recent messages" reminder
-- card in the program editor so the coach doesn't have to remember (e.g. "wants
-- PPLPPL", "rest day Saturday", "focus back/triceps/chest").
--
-- One upserted row per (coach, client). The cache is fresh while the stored
-- latest_message_id still equals the thread's newest message and since_at still
-- equals the program's current updated_at; otherwise the service recomputes.

-- ---------------------------------------------------------------------------
-- 1. "Last program update" anchor.
--    coaching_programs only tracked created_at; the message window ("since I
--    last built their program") needs a timestamp that advances on every save.
-- ---------------------------------------------------------------------------
alter table coaching_programs
  add column if not exists updated_at timestamptz not null default now();

-- ---------------------------------------------------------------------------
-- 2. Cache table.
-- ---------------------------------------------------------------------------
create table if not exists coaching_program_message_notes (
  id                uuid primary key default gen_random_uuid(),
  coach_id          uuid not null references coaching_coaches(id) on delete cascade,
  client_id         uuid not null references coaching_clients(id) on delete cascade,
  since_at          timestamptz,     -- program updated_at the extraction ran "after"
  latest_message_id uuid,            -- newest direct message included in this extraction
  message_count     int not null default 0,
  notes             jsonb not null default '[]'::jsonb,
  -- Shape: [{text, category, source_message_id, source_excerpt}]
  --   category ∈ split | schedule | focus | exercise_pref | injury | nutrition | other
  generated_at      timestamptz not null default now(),
  unique (coach_id, client_id)
);

create index if not exists idx_program_message_notes_client
  on coaching_program_message_notes (client_id);

alter table coaching_program_message_notes enable row level security;
-- service role only; surfaced to coaches through the coach API.

comment on table coaching_program_message_notes is
  'Cached LLM extraction of program/nutrition asks from a client''s chat since the last program update. One upserted row per (coach, client); recomputed when new messages arrive or the program is updated.';
