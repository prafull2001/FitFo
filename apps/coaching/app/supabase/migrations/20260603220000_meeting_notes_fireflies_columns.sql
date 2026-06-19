-- Fireflies.ai webhook ingest: extend meeting_notes with the columns the
-- meeting-notes-webhook edge function writes.
--
-- meeting_notes already exists (20260601600000_meeting_notes.sql) keyed on
-- booking_id. Fireflies fires per call regardless of whether the call came
-- through Cal.com, so the Fireflies path inserts a notes row that may not
-- have a booking_id at all. We make booking_id nullable, add provenance
-- columns, and dedupe on fireflies_transcript_id so retries idempotent.

alter table meeting_notes
  add column if not exists source                  text default 'manual',
  add column if not exists fireflies_transcript_id text,
  add column if not exists transcript_url          text,
  add column if not exists raw_summary             jsonb,
  add column if not exists action_items            text[] default '{}'::text[],
  add column if not exists key_topics              text[] default '{}'::text[],
  add column if not exists meeting_kind            text,
  add column if not exists meeting_title           text;

-- Fireflies rows have no booking_id. Original migration declared
-- booking_id NOT NULL with a unique constraint; relax both so the same
-- table can hold both Cal.com-keyed rows and Fireflies-keyed rows.
alter table meeting_notes
  alter column booking_id drop not null;

-- Unique on fireflies_transcript_id so Fireflies retries upsert cleanly.
-- Partial index, nulls (Cal.com rows) are not constrained.
create unique index if not exists meeting_notes_fireflies_transcript_uniq
  on meeting_notes (fireflies_transcript_id)
  where fireflies_transcript_id is not null;

-- Fast lookup by source for analytics ("how many calls did Fireflies catch
-- this week vs. how many we logged manually").
create index if not exists meeting_notes_source_idx
  on meeting_notes (source, created_at desc);
