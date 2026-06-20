-- 040_exercise_form_guide.sql
-- Adds MoveKit media + form guide metadata columns to exercises.
-- Marks all existing rows as legacy so only MoveKit-imported rows
-- appear in the user-facing catalog.

alter table public.exercises
  add column if not exists benefits          text[]   not null default '{}',
  add column if not exists step_instructions jsonb    not null default '[]',
  add column if not exists common_mistakes   text[]   not null default '{}',
  add column if not exists about             text     null,
  add column if not exists poster_path       text     null,
  add column if not exists animation_path    text     null,
  add column if not exists media_provider    text     null,
  add column if not exists media_license     text     null,
  add column if not exists media_match_quality text   null,
  add column if not exists media_canonical_name text  null,
  add column if not exists catalog_source    text     null,
  add column if not exists catalog_visible   boolean  not null default false;

alter table public.exercises
  drop constraint if exists exercises_media_match_quality_chk;
alter table public.exercises
  add constraint exercises_media_match_quality_chk
    check (media_match_quality in ('exact', 'equipment_variant', 'similar_movement'));

alter table public.exercises
  drop constraint if exists exercises_catalog_source_chk;
alter table public.exercises
  add constraint exercises_catalog_source_chk
    check (catalog_source in ('movekit', 'legacy'));

-- Mark all pre-existing rows as legacy
update public.exercises
  set catalog_source = 'legacy'
  where catalog_source is null;
