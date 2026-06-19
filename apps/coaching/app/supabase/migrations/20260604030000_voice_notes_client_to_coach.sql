-- ============================================================================
-- Panel Loop R1 P0 #1, client → coach voice notes.
--
-- The original coach_voice_notes table was coach-only (broadcast to clients).
-- Panel feedback: clients should be able to send a 30-60s voice note back to
-- their assigned coach (e.g. "shoulder felt off in set 3, here's what I did").
-- Adds the columns the voice-note-send edge function now writes when the
-- request is authenticated with a client token instead of the coach passcode.
--
-- Naming:
--   from_client_id , set when the sender is a client (else null, coach sent)
--   to_coach_id    , set when the recipient is a coach (else null, broadcast)
--   to_client_id   , set when a coach addresses a single client 1:1
-- Existing coach broadcasts continue to use coach_id + audience + recipient_ids.
-- ============================================================================

alter table coach_voice_notes
  add column if not exists from_client_id uuid references clients(id) on delete cascade,
  add column if not exists to_coach_id    uuid references coaches(id) on delete cascade,
  add column if not exists to_client_id   uuid references clients(id) on delete cascade,
  -- Allow coach_id to be null on client-originated rows (was NOT NULL before).
  alter column coach_id drop not null;

create index if not exists idx_voice_notes_from_client
  on coach_voice_notes(from_client_id, created_at desc)
  where from_client_id is not null;
create index if not exists idx_voice_notes_to_coach
  on coach_voice_notes(to_coach_id, created_at desc)
  where to_coach_id is not null;
create index if not exists idx_voice_notes_to_client
  on coach_voice_notes(to_client_id, created_at desc)
  where to_client_id is not null;
