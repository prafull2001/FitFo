-- Equipment the user has access to (canonical tokens from exercise catalog).
alter table if exists public.profile_onboarding
  add column if not exists available_equipment text[] not null default '{}';

comment on column public.profile_onboarding.available_equipment is
  'Canonical equipment tokens the user can train with (barbell, dumbbell, machine, etc.).';
