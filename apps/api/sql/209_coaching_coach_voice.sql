-- Coach voice clones (ElevenLabs) — lets a coach send voice messages to clients
-- in their own voice without recording each one.
--
-- The clone itself lives at ElevenLabs; we only keep the voice id plus enough
-- metadata to render setup state in the dashboard. Deleting the clone clears
-- these columns (see app/services/elevenlabs_voice.py).

alter table public.coaching_coaches
  add column if not exists voice_clone_id          text,
  add column if not exists voice_clone_name        text,
  add column if not exists voice_clone_created_at  timestamptz,
  -- ElevenLabs returns requires_verification for clones that still need the
  -- account's voice-captcha before synthesis is allowed.
  add column if not exists voice_clone_needs_verification boolean not null default false;

comment on column public.coaching_coaches.voice_clone_id is
  'ElevenLabs voice_id for this coach''s cloned voice; null when no clone exists.';
comment on column public.coaching_coaches.voice_clone_needs_verification is
  'True while ElevenLabs still requires voice verification before synthesis.';

-- Audio voice notes reuse coaching_chat_messages.media_url/media_type
-- (media_type = 'audio/mpeg'); no new message table is needed.
