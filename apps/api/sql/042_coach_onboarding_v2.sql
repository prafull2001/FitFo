-- Coach onboarding v2: brand+proof → client+promise → first program →
-- personalization → offer+publish. Adds structured fields for landing pages,
-- program generation, Fit Check quiz config, and publish-ready offers.

-- Public coach profile / trust signals
alter table public.coaching_coaches
  add column if not exists instagram_url text,
  add column if not exists tiktok_url text,
  add column if not exists youtube_url text,
  add column if not exists proof_line text,
  add column if not exists years_training int,
  add column if not exists years_coaching int,
  add column if not exists clients_helped int,
  add column if not exists ideal_client text;

comment on column public.coaching_coaches.proof_line is
  'Short credibility line shown on the public coach landing page.';

-- Program metadata for offers, Fit Check, and personalization rules
alter table public.coaching_programs
  add column if not exists metadata jsonb not null default '{}'::jsonb;

comment on column public.coaching_programs.metadata is
  'Offer, Fit Check quiz, personalization, and generation config from onboarding.';

-- Onboarding answers (v2 fields; legacy columns kept for backward compatibility)
alter table public.coaching_coach_onboarding
  add column if not exists testimonials jsonb not null default '[]'::jsonb,
  add column if not exists primary_result text,
  add column if not exists one_line_promise text,
  add column if not exists ideal_client text,
  add column if not exists best_for text[] not null default '{}',
  add column if not exists not_best_for text[] not null default '{}',
  add column if not exists program_name text,
  add column if not exists program_description text,
  add column if not exists main_goal text,
  add column if not exists program_experience_level text,
  add column if not exists training_days_per_week int,
  add column if not exists equipment text,
  add column if not exists workout_length text,
  add column if not exists split_type text,
  add column if not exists body_focus text[] not null default '{}',
  add column if not exists first_program_id uuid references public.coaching_programs(id) on delete set null,
  add column if not exists personalization_enabled boolean not null default true,
  add column if not exists personalization_inputs text[] not null default '{}',
  add column if not exists allowed_substitutions text[] not null default '{}',
  add column if not exists progression_style text,
  add column if not exists check_in_type text,
  add column if not exists weekly_check_in_questions text[] not null default '{}',
  add column if not exists client_questions_enabled boolean not null default true,
  add column if not exists broadcasts_enabled boolean not null default true,
  add column if not exists fit_check_config jsonb not null default '{}'::jsonb,
  add column if not exists offer_type text,
  add column if not exists free_sample_workout_enabled boolean not null default true,
  add column if not exists cta_text text,
  add column if not exists publish_status text not null default 'draft';

comment on column public.coaching_coach_onboarding.publish_status is
  'draft | published — whether the first program offer is live on the coach page.';
