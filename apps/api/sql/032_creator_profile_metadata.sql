-- Rich coach profile metadata for the creator workout library + mobile app.
-- Structured columns for fields we query/display; ``metadata`` jsonb holds
-- anything else without another migration.

alter table public.creators
  add column if not exists coach_type text,
  add column if not exists tagline text,
  add column if not exists bio text,
  add column if not exists accent_color text,
  add column if not exists location text,
  add column if not exists years_coaching integer,
  add column if not exists audience text,
  add column if not exists certifications text[] not null default '{}',
  add column if not exists specialties text[] not null default '{}',
  add column if not exists training_styles text[] not null default '{}',
  add column if not exists social_links jsonb not null default '{}',
  add column if not exists featured boolean not null default false,
  add column if not exists sort_order integer not null default 0,
  add column if not exists metadata jsonb not null default '{}';

create index if not exists creators_featured_sort_idx
  on public.creators (featured desc, sort_order asc, handle asc);
