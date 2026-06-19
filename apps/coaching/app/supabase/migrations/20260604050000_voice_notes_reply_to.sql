-- ============================================================================
-- Panel Loop R2 P1, client voice notes can quote a coach voice note.
--
-- The SPA reply UI lets a client thread a voice note off the coach voice
-- note they're responding to. Server was silently dropping the field on
-- handleClientSend, so the reply threading was lost on the coach side.
-- Adds an optional self-FK so the coach surface can render the
-- "in reply to: <preview>" header above the inbound note.
-- ============================================================================

alter table coach_voice_notes
  add column if not exists reply_to_voice_note_id uuid references coach_voice_notes(id) on delete set null;

create index if not exists idx_voice_notes_reply_to
  on coach_voice_notes(reply_to_voice_note_id)
  where reply_to_voice_note_id is not null;
