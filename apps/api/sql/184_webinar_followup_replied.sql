-- Allow free-text DM replies to clear "awaiting response" on Outreach recipients.
-- Structured buttons (interested / not_interested) still win when tapped later.

alter table public.webinar_followup_recipients
  drop constraint if exists webinar_followup_recipients_response_check;

alter table public.webinar_followup_recipients
  add constraint webinar_followup_recipients_response_check
  check (
    response is null
    or response in ('interested', 'not_interested', 'replied')
  );

alter table public.webinar_followup_campaigns
  add column if not exists replied_count integer not null default 0;

comment on column public.webinar_followup_recipients.response is
  'Structured button (interested/not_interested) or free-text DM reply (replied).';
