-- A FitFo member can purchase coaching from multiple coaches. Keep one roster
-- row per (coach, profile), rather than globally reserving a buyer's email or
-- profile for the first coach they joined.
--
-- Safe to re-run.

drop index if exists public.idx_clients_lower_email_unique;
drop index if exists public.coaching_clients_profile_id_uidx;

create unique index if not exists coaching_clients_coach_profile_id_uidx
  on public.coaching_clients (coach_id, profile_id)
  where profile_id is not null;

create unique index if not exists coaching_clients_coach_lower_email_active_unique
  on public.coaching_clients (coach_id, lower(email))
  where status = 'active';

comment on index public.coaching_clients_coach_profile_id_uidx is
  'A member appears at most once on each coach roster, while remaining free to join other coaches.';
