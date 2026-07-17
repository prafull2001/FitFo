-- Platform coach used as roster owner for FitFo Pro self-serve nutrition.
-- Safe to re-run.

insert into public.coaching_coaches (
  id,
  email,
  name,
  handle,
  timezone,
  active,
  listed_in_discover
)
values (
  'a1000000-0000-4000-8000-0000000000f1',
  'pro-nutrition@fitfo.app',
  'FitFo Pro',
  'fitfo-pro',
  'America/Los_Angeles',
  true,
  false
)
on conflict (email) do update
set
  name = excluded.name,
  handle = excluded.handle,
  active = true,
  listed_in_discover = false;

-- Prefer a stable handle unique index hit if email already existed under another id.
update public.coaching_coaches
set
  name = 'FitFo Pro',
  handle = 'fitfo-pro',
  active = true,
  listed_in_discover = false
where handle = 'fitfo-pro'
   or email = 'pro-nutrition@fitfo.app';
