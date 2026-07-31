-- Athlete preferred display units (imperial lb/ft·in vs metric kg/cm).
-- Collected on the onboarding height/weight step; also syncable mid-session.

alter table public.profile_onboarding
  add column if not exists measurement_unit text;

alter table public.profile_onboarding
  drop constraint if exists profile_onboarding_measurement_unit_allowed;

alter table public.profile_onboarding
  add constraint profile_onboarding_measurement_unit_allowed
  check (
    measurement_unit is null
    or measurement_unit in ('imperial', 'metric')
  );

comment on column public.profile_onboarding.measurement_unit is
  'Preferred UI units: imperial (lb, ft/in) or metric (kg, cm).';
