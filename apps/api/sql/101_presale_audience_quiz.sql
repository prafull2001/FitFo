-- Presale audience quiz — quick tap-through answers stored on signup leads.
--
-- Collected on fitfo.app presale modals (2:1 and per-coach waitlists) before
-- contact info. JSON shape: { "goal": "build_muscle", "frequency": "3_4", ... }.
--
-- Safe to re-run.

alter table public.coaching_2on1_presale_leads
  add column if not exists audience_quiz jsonb;

alter table public.coaching_presale_leads
  add column if not exists audience_quiz jsonb;

comment on column public.coaching_2on1_presale_leads.audience_quiz is
  'Quick presale quiz answers (goal, frequency, experience, blocker) for audience insights.';

comment on column public.coaching_presale_leads.audience_quiz is
  'Quick presale quiz answers (goal, frequency, experience, blocker) for audience insights.';
