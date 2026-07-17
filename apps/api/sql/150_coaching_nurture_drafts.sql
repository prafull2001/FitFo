-- Join-time nurture drafts: personalized messages generated when a client
-- joins, shown to the coach for edit/approve before send. Never auto-sent.

create table if not exists coaching_nurture_drafts (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid not null references coaching_coaches(id) on delete cascade,
  client_id       uuid not null references coaching_clients(id) on delete cascade,
  kind            text not null default 'join',
  sequence_index  int not null default 0,
  body            text not null,
  status          text not null default 'pending'
                    check (status in ('pending', 'sent', 'dismissed')),
  focus           jsonb not null default '[]'::jsonb,
  generated_at    timestamptz not null default now(),
  sent_at         timestamptz,
  updated_at      timestamptz not null default now(),
  unique (coach_id, client_id, kind, sequence_index)
);

create index if not exists idx_nurture_drafts_coach_pending
  on coaching_nurture_drafts (coach_id, status, generated_at desc)
  where status = 'pending';

create index if not exists idx_nurture_drafts_client
  on coaching_nurture_drafts (client_id);

alter table coaching_nurture_drafts enable row level security;

comment on table coaching_nurture_drafts is
  'AI join-nurture message drafts for coaches to edit and send. One row per message step; never auto-sent.';
