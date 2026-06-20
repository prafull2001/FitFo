-- Link a coaching client to a FitFo app account (profile).
--
-- The coach links a client to their FitFo @username/uuid from the dashboard;
-- the mobile app then auto-resolves coaching data by profile_id (no code).
-- profile_id already exists (036). This just records when the link happened.

alter table public.coaching_clients
  add column if not exists linked_at timestamptz;

-- One FitFo profile maps to at most one coaching client.
create unique index if not exists coaching_clients_profile_id_uidx
  on public.coaching_clients (profile_id)
  where profile_id is not null;
