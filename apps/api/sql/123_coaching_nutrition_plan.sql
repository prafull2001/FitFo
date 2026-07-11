-- Coach-authored nutrition guidance stored on the client's targets row.
-- Macros + weekly meal_plan already live on coaching_nutrition_targets;
-- this column holds the markdown plan coaches edit in Programs (parallel to
-- coaching_plan_jobs.nutrition_markdown for intake-led delivery).

alter table if exists coaching_nutrition_targets
  add column if not exists nutrition_markdown text;

comment on column coaching_nutrition_targets.nutrition_markdown is
  'Coach-edited nutrition guidance (markdown). Shown to the client when no ready plan job carries nutrition_markdown.';
