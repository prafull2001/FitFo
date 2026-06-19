-- ============================================================================
-- Panel Loop R2 P0 #1, coach read-state on meeting_notes.
--
-- The SPA's MeetingNotesChip on Coach Today shows a "new" badge on notes the
-- coach hasn't opened yet. We need a per-coach "viewed_at" timestamp so that
-- badge can clear when the coach actually opens the note panel.
--
-- One note per booking already enforces "one coach can own this row" so a
-- single timestamptz column on the row is enough, no separate join table.
-- ============================================================================

alter table meeting_notes
  add column if not exists coach_viewed_at timestamptz;

-- Partial index for the unread-count read path the dashboard uses every load.
create index if not exists idx_meeting_notes_coach_unread
  on meeting_notes(coach_id, created_at desc)
  where coach_viewed_at is null;
