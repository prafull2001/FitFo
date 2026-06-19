-- R30b: track that the pre-call intake email was sent to the lead. The
-- coach reads this on PreCallPrepCard so they know whether to expect
-- intake answers when prepping the call.
alter table leads
  add column if not exists precall_intake_sent_at timestamptz,
  add column if not exists precall_intake_completed_at timestamptz;

create index if not exists leads_precall_intake_idx
  on leads(precall_intake_completed_at)
  where precall_intake_completed_at is not null;
