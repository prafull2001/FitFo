-- Align the saved onboarding age range with the birthday preview wheel.

alter table if exists public.profile_onboarding
  drop constraint if exists profile_onboarding_age_check;

alter table if exists public.profile_onboarding
  add constraint profile_onboarding_age_check
    check (age between 1 and 100);
