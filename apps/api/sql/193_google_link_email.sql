-- Store the Google account email separately from profile.email so linked
-- accounts can show which Google identity is attached in settings.
alter table public.profiles
  add column if not exists google_email text null;
