-- Coach onboarding v4 — the multi-offer unlock.
--
-- v3 modeled a coach as having ONE offer (coach_offer jsonb). The real creator
-- business sells a stack: 1:1 coaching, group/mass coaching, programs, or a
-- hybrid mix. v4 replaces the single offer with:
--
--   * offer_types text[]  — what the coach chose to sell (one_on_one, mass,
--                           program, hybrid). Drives which setup pages the
--                           onboarding wizard shows (branching).
--   * offers     jsonb    — an array of offer objects, one per selected type,
--                           each self-contained: name, price, capacity, CTA,
--                           application settings, includes, etc.
--   * client_intake jsonb — the client application builder (which questions are
--                           on, plus per-offer extra questions).
--   * policies   jsonb    — refunds, cancellation, disclaimers, certifications.
--
-- coach_offer (v3, singular) is kept for backward compatibility and backfilled
-- into offers[] so existing coaches don't lose their setup.

alter table public.coaching_coach_onboarding
  add column if not exists offer_types   text[] not null default '{}',
  add column if not exists offers        jsonb  not null default '[]'::jsonb,
  add column if not exists client_intake jsonb  not null default '{}'::jsonb,
  add column if not exists policies       jsonb  not null default '{}'::jsonb;

comment on column public.coaching_coach_onboarding.offer_types is
  'What the coach sells: subset of {one_on_one, mass, program, hybrid}. Drives wizard branching.';
comment on column public.coaching_coach_onboarding.offers is
  'Array of offer objects, one per selected type. Each is self-contained (price, capacity, CTA, application settings).';
comment on column public.coaching_coach_onboarding.client_intake is
  'Client application builder: enabled questions + per-offer extra questions.';
comment on column public.coaching_coach_onboarding.policies is
  'Refund/cancellation policy, disclaimers, certification + nutrition/medical settings.';

-- Backfill: lift the single v3 coach_offer into the new offers[] array so
-- mid-migration coaches keep their offer. Only touch rows that actually have a
-- non-empty coach_offer and haven't been migrated yet.
update public.coaching_coach_onboarding
  set offers = jsonb_build_array(coach_offer)
  where offers = '[]'::jsonb
    and coach_offer is not null
    and coach_offer <> '{}'::jsonb;
