-- No-show Outreach: RSVP'd for the live but did not join.
-- Tracks audience on recipients and stores a separate post-call DM template.

alter table public.webinar_followup_configs
  add column if not exists no_show_message_copy text;

alter table public.webinar_followup_campaigns
  add column if not exists no_show_message_copy text,
  add column if not exists attended_count integer not null default 0,
  add column if not exists no_show_count integer not null default 0;

alter table public.webinar_followup_recipients
  add column if not exists audience text not null default 'attended';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'webinar_followup_recipients_audience_check'
  ) then
    alter table public.webinar_followup_recipients
      add constraint webinar_followup_recipients_audience_check
      check (audience in ('attended', 'no_show'));
  end if;
end $$;

create index if not exists webinar_followup_recipients_audience_idx
  on public.webinar_followup_recipients (campaign_id, audience);

comment on column public.webinar_followup_recipients.audience is
  'attended = joined the live; no_show = RSVP/signup without joining.';
comment on column public.webinar_followup_campaigns.no_show_message_copy is
  'DM template for RSVP no-shows ({name} filled at send time).';
