-- Coach nutrition agent: store recipe drafts + slot skeleton on plan-review jobs
-- so Generate can persist before Send, without touching live client targets.

alter table public.coaching_plan_jobs
  add column if not exists nutrition_skeleton jsonb;

alter table public.coaching_plan_jobs
  add column if not exists meal_plan jsonb;

alter table public.coaching_plan_jobs
  add column if not exists meal_plan_fingerprint text;

comment on column public.coaching_plan_jobs.nutrition_skeleton is
  'Coach/agent-owned meal slots (meals_per_day + days[].meals[].slot). Culin fills recipes.';
comment on column public.coaching_plan_jobs.meal_plan is
  'Draft weekly recipe plan (Hub shape). Copied to coaching_nutrition_targets on approve.';
comment on column public.coaching_plan_jobs.meal_plan_fingerprint is
  'Hash of macros+skeleton used when meal_plan was generated. Mismatch => dirty / regenerate.';
