-- Username + password sign-in for FitFo athletes (bypasses SMS OTP when needed).
-- password_hash uses the same PBKDF2 format as coaching auth:
-- pbkdf2:<iter>:<salt_hex>:<hash_hex>

alter table public.profiles
  add column if not exists password_hash text,
  add column if not exists password_set_at timestamptz;

comment on column public.profiles.password_hash is
  'PBKDF2-SHA256 athlete password (pbkdf2:<iter>:<salt_hex>:<hash_hex>). Set at signup or in settings.';
comment on column public.profiles.password_set_at is
  'When the athlete last set their password. Null means password auth is unavailable.';

-- Extend identity-present check so username+password accounts are valid without phone/OAuth.
do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conname = 'profiles_identity_present_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      drop constraint profiles_identity_present_check;
  end if;

  alter table public.profiles
    add constraint profiles_identity_present_check
    check (
      phone is not null
      or apple_user_id is not null
      or google_user_id is not null
      or (username is not null and password_hash is not null)
    );
end;
$$;
