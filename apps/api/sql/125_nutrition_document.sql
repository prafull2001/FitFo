-- Structured nutrition plan document (deterministic sections + probabilistic content).
-- Rendered markdown stays on nutrition_markdown for mobile clients.

alter table if exists coaching_nutrition_targets
  add column if not exists nutrition_document jsonb;

comment on column coaching_nutrition_targets.nutrition_document is
  'Structured nutrition plan (versioned JSON). Source of truth for coach UI; markdown is derived for clients.';
