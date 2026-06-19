-- 500-user hardening, infra layer (from the prod-readiness audit).

-- P1: funnel scan index (me-cohort lead_events scan sorts the full event set).
create index if not exists idx_lead_events_created on lead_events(created_at desc);

-- P1: RLS parity for tables created after the point-in-time lockdown migration.
-- Both already have RLS enabled in their own files; force it + revoke the anon
-- and authenticated grants so a future direct-PostgREST path can't read PII.
-- All access is via service-role edge functions, so this is invisible to the app.
alter table notification_prefs force row level security;
revoke all on notification_prefs from anon, authenticated;
alter table cardio_logs force row level security;
revoke all on cardio_logs from anon, authenticated;

-- P1: program-generate-tick stranding fix needs a claim timestamp so a sweep can
-- revert clients stuck in 'generating' (claimed but the tick died mid-AI-call).
alter table clients add column if not exists program_generation_claimed_at timestamptz;
