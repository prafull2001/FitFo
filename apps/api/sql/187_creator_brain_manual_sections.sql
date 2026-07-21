-- Creator Brain: coach-authored section content.
--
-- Coaches can write their training philosophy (and any other section) by hand
-- instead of — or alongside — the TikTok distillation. Manual content lives in
-- its own column rather than in `sections` so an incremental rebuild, which
-- feeds the raw `sections` column back to the LLM as `existing_brain_sections`,
-- can never rewrite or drop what the coach wrote themselves.
--
-- Shape: {"<section_key>": {"summary": text, "points": [text, ...]}}
-- Read-time merge into `sections` happens in coaching_creator_brain.serialize().

alter table public.coaching_creator_brain
  add column if not exists manual_sections jsonb not null default '{}'::jsonb;

comment on column public.coaching_creator_brain.manual_sections is
  'Coach-authored section content, keyed by section id. Merged over the AI-distilled sections on read; never overwritten by a rebuild.';
