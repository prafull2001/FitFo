-- Explicit SMS marketing / notifications opt-in captured at phone signup or link.

alter table public.profiles
  add column if not exists sms_opt_in_at timestamptz,
  add column if not exists sms_opt_in_source text;

create index if not exists idx_profiles_sms_opt_in
  on public.profiles (sms_opt_in_at)
  where sms_opt_in_at is not null;
