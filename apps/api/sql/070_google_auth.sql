-- Sign in with Google identifies users by a stable `sub` claim, unique per
-- Google account and per OAuth project. Store that as google_user_id. The
-- `email` column already exists (added in 009_apple_auth.sql) and is reused.
alter table public.profiles
  add column if not exists google_user_id text null;

-- Google's `sub` is globally unique, so enforce that at the DB level.
create unique index if not exists profiles_google_user_id_uidx
  on public.profiles (google_user_id)
  where google_user_id is not null;

-- Extend the identity-present check so a Google-only account (no phone, no
-- Apple ID) is valid. Drop and re-add since CHECK constraints aren't alterable.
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
    );
end;
$$;
