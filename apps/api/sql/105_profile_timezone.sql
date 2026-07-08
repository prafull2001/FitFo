-- IANA timezone captured from the device when registering for push notifications.
-- Used to gate server-driven pushes to sensible local hours.

alter table public.profiles
  add column if not exists timezone text;

comment on column public.profiles.timezone is
  'IANA timezone from the device at push-token registration (e.g. Europe/Vilnius).';
