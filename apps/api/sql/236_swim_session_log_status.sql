-- Swim session logging flow: completion status alongside RPE.
--
-- The end-of-week rebuild needs to tell "hard but finished" apart from "cut it
-- short" — an RPE of 8 means opposite things in those two cases. Existing rows
-- predate the flow and are backfilled to 'completed', which is what logging a
-- session used to imply.
--
-- Additive and safe to re-run.

alter table public.coaching_swim_session_logs
  add column if not exists status text;

alter table public.coaching_swim_session_logs
  drop constraint if exists coaching_swim_session_logs_status_allowed;
alter table public.coaching_swim_session_logs
  add constraint coaching_swim_session_logs_status_allowed
  check (status is null or status in ('completed', 'modified', 'partial', 'skipped'));

update public.coaching_swim_session_logs
  set status = 'completed'
  where status is null;

comment on column public.coaching_swim_session_logs.status is
  'How the session actually went: completed | modified | partial | skipped. '
  'NULL (pre-flow rows) reads as completed. Skipped rows carry notes only — no '
  'RPE or distance — so the rebuild can separate missed sessions from easy ones.';
