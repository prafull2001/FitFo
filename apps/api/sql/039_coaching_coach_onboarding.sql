-- Coach first-run onboarding.
--
-- After a coach gets a login, the dashboard walks them through a short wizard
-- (brand → audience → niche → first offer) whose payoff is launching their
-- first program. We capture the answers so we can actually run their business
-- off real data, not just so the form feels nice.
--
--   * coaching_coaches.onboarded_at — non-null once the wizard is finished;
--     the dashboard shows the wizard until then.
--   * coaching_coach_onboarding    — one row per coach with the structured
--     answers. Explicit columns for the things we report/segment on, plus a
--     `raw` jsonb escape hatch for anything the wizard captures that hasn't
--     earned its own column yet.

alter table public.coaching_coaches
  add column if not exists onboarded_at timestamptz;

comment on column public.coaching_coaches.onboarded_at is
  'Set when the coach completes the first-run onboarding wizard. Null = show the wizard.';

-- Existing coaches are already up and running — don't drop them into a first-run
-- wizard. Only coaches created after this migration (onboarded_at default null)
-- get the onboarding flow.
update public.coaching_coaches
  set onboarded_at = coalesce(created_at, now())
  where onboarded_at is null;

create table if not exists public.coaching_coach_onboarding (
  coach_id            uuid primary key references public.coaching_coaches(id) on delete cascade,

  -- Audience & platform
  primary_platform    text,                       -- instagram / tiktok / youtube / other
  other_platforms     text[] not null default '{}',
  audience_size       text,                        -- range bucket, e.g. "10k-50k"
  audience_asks       text,                        -- what followers ask them for most

  -- Niche & coaching style
  specialties         text[] not null default '{}',
  experience_level    text,                        -- new / building / established / expert
  who_you_help        text,
  coaching_style      text,

  -- First offer & pricing
  offer_goal          text,                        -- fat_loss / muscle / strength / general / ...
  offer_level         text,                        -- beginner / intermediate / advanced
  offer_length_weeks  int,
  offer_days_per_week int,
  offer_is_paid       boolean,
  offer_price_cents   int,

  raw                 jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.coaching_coach_onboarding is
  'One row per coach: structured answers captured by the first-run onboarding wizard.';

alter table public.coaching_coach_onboarding enable row level security;
