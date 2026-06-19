-- 2026-06-05 de-pivot: restore Nuno as an equal coach.
-- The earlier same-day pivot migration (20260605200000_pivot_jacob_only_group_only.sql)
-- deleted Nuno's coach row and reassigned his programs / templates / library to
-- Jacob. Ethan clarified afterward that Jacob and Nuno are equal partners; the
-- pivot was meant to drop 1-on-1 and consolidate to a single Group Training tier,
-- not to remove Nuno entirely. This migration restores his coach row at the
-- original UUID so historical FK references resolve and so the coach app's
-- multi-coach surfaces have someone to surface again. Nuno's philosophy rules
-- (332 archived to _archived/nuno_philosophy_rules_2026-06-05.json) are restored
-- separately by scripts/restore_nuno_philosophy.mjs because they are too many
-- to inline cleanly.
--
-- What this migration intentionally does NOT do:
--  - re-add the 1-on-1 columns (one_on_one_capacity, is_accepting_one_on_one,
--    cal_com_one_on_one_url, cal_com_discovery_url, one_on_one_price_cents).
--    Those stay dropped. The product is single-tier Group Training.
--  - re-add the awaiting_first_call program_generation_state value. Still gone.
--  - move Jacob's reassigned programs / workout_templates / exercise_library
--    back to Nuno. Those rows live with Jacob now and that's fine; they were
--    legitimately Jacob's anyway.
--  - re-add Nuno's voice_calibration row. That table was cascade-cleared.
--    Voice calibration rebuilds from the philosophy rules pipeline.

insert into coaches (
  id, email, name, handle, timezone,
  founder_price_cents, steady_price_cents, cohort_cap,
  bio, active, brand_name, created_at
) values (
  'b50affa6-8515-4c90-a619-1fce62ed4bb5',
  'nuno@placeholder.coach',
  'Nuno',
  'nuno',
  'America/Los_Angeles',
  10000, 10000, 50,
  'Coach Nuno. programming, strength, performance. equal partner with Jacob in the group training program.',
  true,
  'Jacob and Nuno',
  now()
)
on conflict (id) do update
  set name = excluded.name,
      handle = excluded.handle,
      email = excluded.email,
      timezone = excluded.timezone,
      bio = excluded.bio,
      active = true,
      brand_name = coalesce(coaches.brand_name, excluded.brand_name);

-- Backfill Jacob's brand_name to "Jacob and Nuno" if it's still on the old
-- "Jacob's Coaching" placeholder. The SettingsPanel BrandCard can override.
update coaches
  set brand_name = 'Jacob and Nuno'
where handle = 'jacob'
  and (brand_name is null or brand_name = 'Jacob''s Coaching');

-- Sanity comment columns to reflect the new shared default.
comment on column coaches.brand_name is
  'Display brand name override. Default for the active pair is "Jacob and Nuno"; coaches can change it from the Settings panel.';
