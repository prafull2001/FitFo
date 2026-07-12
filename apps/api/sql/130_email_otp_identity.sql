-- Email-OTP sign-in: allow accounts whose only identity is a verified email.
--
-- The email-OTP flow (auth/send-email-otp + auth/verify-email-otp) proves
-- ownership of the address before insert, so `email` alone is now a valid
-- login identity alongside phone / Apple / Google / username+password.
-- Extends the check from 096_profile_password_auth.sql; drop and re-add since
-- CHECK constraints aren't alterable. Idempotent; safe to re-run.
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
      or email is not null
    );
end;
$$;
