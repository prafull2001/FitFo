-- Creator Brain: one row per coach holding the AI-distilled coaching
-- knowledge base (programming philosophy, exercise preferences, progression
-- rules, nutrition philosophy, tone, injury mods, beginner-vs-advanced
-- rules, never-recommends) built from their scraped content.
--
-- MVP source is a TikTok profile scrape (captions + top-video transcripts);
-- `sections` is the LLM output keyed by section id, `source_stats` tracks
-- pipeline progress so the dashboard can poll while a build runs.

create table if not exists public.coaching_creator_brain (
  coach_id      uuid primary key references public.coaching_coaches(id) on delete cascade,
  status        text not null default 'idle',  -- idle | running | completed | failed
  source_handle text,
  source_stats  jsonb,
  sections      jsonb,
  error         text,
  started_at    timestamptz,
  generated_at  timestamptz,
  updated_at    timestamptz not null default now()
);

comment on table public.coaching_creator_brain is
  'Per-coach AI-distilled coaching knowledge (Creator Brain), built from scraped creator content.';

alter table public.coaching_creator_brain enable row level security;
