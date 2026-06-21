-- Coach onboarding v3: lightweight multi-step wizard with structured public /
-- private / offer / fit-check objects. No workout building in onboarding.

alter table public.coaching_coaches
  add column if not exists website_url text,
  add column if not exists legal_name text,
  add column if not exists certifications jsonb not null default '[]'::jsonb;

alter table public.coaching_coach_onboarding
  add column if not exists coach_public_profile jsonb not null default '{}'::jsonb,
  add column if not exists coach_private_profile jsonb not null default '{}'::jsonb,
  add column if not exists coach_offer jsonb not null default '{}'::jsonb,
  add column if not exists onboarding_step int not null default 0;

comment on column public.coaching_coach_onboarding.coach_public_profile is
  'Public coach page fields: identity, proof, promise, best-for, etc.';

comment on column public.coaching_coach_onboarding.coach_private_profile is
  'Internal-only coach ops data: capacity, response time, red flags, etc.';

comment on column public.coaching_coach_onboarding.coach_offer is
  'Offer shell / sales card — no workout content.';

comment on column public.coaching_coach_onboarding.onboarding_step is
  'Last completed wizard step (0–9) for resume.';
