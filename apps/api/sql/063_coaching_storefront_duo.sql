-- Storefront "2-on-1 / community" duo config.
--
-- A coach can present their presale/storefront page as a community run with one
-- or more other coaches (shown together, one plan, same checkout). This is a
-- self-serve, presentational config the coach builds from their dashboard by
-- picking other coaches — no separate pricing or billing.
--
-- The JSON is a snapshot of what to render so the storefront never has to resolve
-- other coaches at read time. Shape (camelCase to match the web renderer):
--   {
--     "enabled": true,
--     "layout": "equal" | "lead",   -- equal = co-hosts side by side; lead = this coach is the main photo
--     "name": "Optional community name override",
--     "headline": "Optional headline override",
--     "tagline": "Short pitch line",
--     "coaches": [
--       { "name": "...", "handle": "@x", "role": "Training",
--         "specialty": "...", "photoUrl": "https://...", "coachId": "uuid" }
--     ]
--   }

alter table public.coaching_coaches
  add column if not exists storefront_duo jsonb;

comment on column public.coaching_coaches.storefront_duo is
  'Self-serve 2-on-1/community storefront config (JSON snapshot). When enabled '
  'with 2+ coaches, the presale/storefront page renders the coaches together on '
  'one plan. Presentational only — pricing/checkout are unchanged.';
