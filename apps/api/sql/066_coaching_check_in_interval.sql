-- Per-client check-in cadence (coach-configurable).
-- Default 7 = once per calendar week (Monday-anchored). Other values use a
-- rolling interval from the member's last submission.

alter table public.coaching_clients
  add column if not exists check_in_interval_days integer not null default 7;

alter table public.coaching_clients
  drop constraint if exists coaching_clients_check_in_interval_days_check;

alter table public.coaching_clients
  add constraint coaching_clients_check_in_interval_days_check
  check (check_in_interval_days between 1 and 30);

comment on column public.coaching_clients.check_in_interval_days is
  'Days between member check-ins. 7 = weekly (calendar week). Other values roll from last submission.';
