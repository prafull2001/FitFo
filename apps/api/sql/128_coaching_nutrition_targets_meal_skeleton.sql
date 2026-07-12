-- Ongoing Client Diet agent: dirty-bit for live meal plans on targets.
-- meal_plan already exists; skeleton + fingerprint mirror plan-review jobs.

alter table public.coaching_nutrition_targets
  add column if not exists nutrition_skeleton jsonb;

alter table public.coaching_nutrition_targets
  add column if not exists meal_plan_fingerprint text;

comment on column public.coaching_nutrition_targets.nutrition_skeleton is
  'Coach/agent-owned meal slots (meals_per_day + days[].meals[].slot). Culin fills recipes.';
comment on column public.coaching_nutrition_targets.meal_plan_fingerprint is
  'Hash of macros+skeleton used when meal_plan was generated. Mismatch => dirty / regenerate.';
