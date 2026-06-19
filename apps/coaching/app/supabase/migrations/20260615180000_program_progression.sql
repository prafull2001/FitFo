-- Auto-progression + swap-to-change + weekly exercise feedback.
--
-- program_change_suggestions: a unified queue of proposed program changes that
-- a coach approves or rejects. Two kinds for now:
--   'progression' : double-progression nudges computed from logged performance
--   'swap'        : a repeated client swap promoted to a program change
-- payload holds the proposed adjusted weeks (apply on accept) plus a change list.

create table if not exists program_change_suggestions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  coach_id uuid references coaches(id) on delete set null,
  program_id uuid references programs(id) on delete cascade,
  kind text not null check (kind in ('progression','swap')),
  dedupe_key text,                       -- one pending row per (client, kind, key)
  summary text not null,                 -- coach-facing one-liner list of changes
  changes jsonb not null default '[]'::jsonb,  -- [{exercise, from, to, reason}]
  payload jsonb,                         -- { weeks } adjusted program to apply on accept
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by_coach_id uuid references coaches(id) on delete set null
);

create index if not exists idx_pcs_pending on program_change_suggestions(client_id) where status = 'pending';
create unique index if not exists idx_pcs_dedupe on program_change_suggestions(client_id, kind, dedupe_key) where status = 'pending';

alter table program_change_suggestions enable row level security;
-- service role only; surfaced to coaches via me-cohort, decided via admin actions.

comment on table program_change_suggestions is
  'Proposed program changes (auto-progression + repeated-swap) staged for coach approve/reject. Apply payload.weeks to the client program on accept.';

-- Optional end-of-week exercise feedback (what they are loving / hating).
alter table weekly_check_ins add column if not exists loved_training text;
alter table weekly_check_ins add column if not exists disliked_training text;
