-- Manual cardio logging.
--
-- Clients log cardio they actually did (a run, a bike ride, a row, a walk,
-- etc), independent of any program-prescribed cardio. This is the missing
-- write path: the Cardio tab could only ever SHOW prescribed cardio, never
-- record what the client actually performed.
--
-- Written via the `log` edge function (cardio-log / cardio-delete actions,
-- service role). Read back in me-client as `cardio_logs`. RLS on with no anon
-- policies: service role only, same posture as the rest of the client data.

create table if not exists cardio_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  date date not null default current_date,
  modality text not null,          -- run, walk, bike, row, elliptical, swim, hike, jump_rope, hiit, other
  duration_min int,                -- minutes (optional but usually present)
  distance numeric(7,2),           -- optional, paired with distance_unit
  distance_unit text,              -- 'mi' or 'km'
  intensity text,                  -- easy / moderate / hard / zone 2 etc (free-ish, capped)
  avg_hr smallint,                 -- optional average heart rate
  calories int,                    -- optional
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_cardio_logs_client_date
  on cardio_logs(client_id, date desc);

alter table cardio_logs enable row level security;
-- No permissive policies: service role only (log + me-client edge functions).

comment on table cardio_logs is
  'Client-logged cardio sessions (manual). Separate from program-prescribed cardio. Written/read via the log + me-client edge functions (service role).';
