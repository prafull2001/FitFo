-- Live call recording notes: raw transcript + LLM-cleaned summary for coach dashboard.
-- Safe to re-run.

alter table public.coaching_live_sessions
  add column if not exists transcript_status text
    check (
      transcript_status is null
      or transcript_status in (
        'none',
        'queued',
        'transcribing',
        'cleaning',
        'ready',
        'failed'
      )
    ),
  add column if not exists transcript_raw text,
  add column if not exists transcript_clean text,
  add column if not exists transcript_summary text,
  add column if not exists transcript_key_points jsonb,
  add column if not exists transcript_action_items jsonb,
  add column if not exists transcript_error text,
  add column if not exists transcript_processed_at timestamptz;

comment on column public.coaching_live_sessions.transcript_status is
  'Pipeline state for post-live transcription + LLM notes (none/queued/transcribing/cleaning/ready/failed).';
comment on column public.coaching_live_sessions.transcript_clean is
  'LLM-cleaned readable transcript for coach dashboard.';
comment on column public.coaching_live_sessions.transcript_summary is
  'Short LLM summary of the live call.';
