-- Program-prescribed cardio: link client logs back to a week session id.
-- Safe to re-run.

alter table public.coaching_cardio_logs
  add column if not exists source_cardio_id text,
  add column if not exists program_week int;

create index if not exists idx_cardio_logs_client_source
  on public.coaching_cardio_logs (client_id, source_cardio_id)
  where source_cardio_id is not null;

comment on column public.coaching_cardio_logs.source_cardio_id is
  'Program week cardio session id (weeks[].cardio[].id) when logged from the Plan timer.';
comment on column public.coaching_cardio_logs.program_week is
  'Program week number (1-based) for the prescribed cardio session.';
