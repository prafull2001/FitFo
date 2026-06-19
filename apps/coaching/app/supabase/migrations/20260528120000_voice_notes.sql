-- ============================================================================
-- Voice notes, weekly coach-to-cohort audio drops.
--
-- Panel: Devon + Mike consensus, single highest-retention coaching feature.
-- 30 to 60 seconds, recorded in-app, fans out to all active clients on the
-- coach's roster. Client opens a notification, hits play, hears Jacob or Nuno.
--
-- Three pieces:
--   1. coach_voice_notes   , the audio + caption + audience
--   2. voice_note_deliveries, per-client fan-out + listen tracking
--   3. notifications row    , surfaces in client app drawer (existing table)
--   + storage bucket "voice-notes" (private, signed-URL playback via the
--     voice-note-fetch edge function)
-- ============================================================================

create table if not exists coach_voice_notes (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references coaches(id) on delete cascade,
  audio_path    text not null,           -- storage object key, e.g. "<coach_id>/<id>.webm"
  audio_mime    text not null default 'audio/webm',
  duration_sec  int,
  caption       text,                    -- one-line text the coach types alongside the recording
  audience      text not null default 'active_clients'
                  check (audience in ('active_clients','one_on_one','group','custom')),
  recipient_ids uuid[] default '{}',     -- when audience='custom'; otherwise resolved at send time
  delivered_to  int not null default 0,  -- denormalized count
  created_at    timestamptz not null default now()
);
create index if not exists idx_voice_notes_coach on coach_voice_notes(coach_id, created_at desc);

create table if not exists voice_note_deliveries (
  voice_note_id uuid not null references coach_voice_notes(id) on delete cascade,
  client_id     uuid not null references clients(id) on delete cascade,
  delivered_at  timestamptz not null default now(),
  listened_at   timestamptz,
  primary key (voice_note_id, client_id)
);
create index if not exists idx_voice_note_deliveries_client
  on voice_note_deliveries(client_id, delivered_at desc);

-- Storage bucket, private. Reads happen via signed URLs minted by the
-- voice-note-fetch edge function for clients with a delivery row.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'voice-notes',
  'voice-notes',
  false,                                  -- private
  5242880,                                -- 5 MiB cap (more than enough for 60 sec webm/opus)
  array['audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/wav']
)
on conflict (id) do nothing;

alter table coach_voice_notes     enable row level security;
alter table voice_note_deliveries enable row level security;
-- Service-role only, same pattern as the rest of the app.
