-- R30: ManyChat inbound + heat routing.
--
-- ManyChat handles the IG-side setter conversation, then webhooks the
-- lead into our pipeline at the right depth. A "warm" lead skips the
-- in-app NEPQ qualifier entirely and goes straight to Cal.com; cold/
-- lurker leads still get the full landing-page + qualifier flow.
--
-- manychat_subscriber_id provides idempotency for the inbound webhook ,
-- ManyChat may retry; we upsert on this key.
--
-- qualification_tier captures how hot the lead arrived. The SPA reads
-- ?heat= from the URL and persists it onto the lead row; the
-- LandingPage uses it to decide whether to render the qualifier or
-- skip straight to booking.

alter table leads
  add column if not exists manychat_subscriber_id text,
  add column if not exists qualification_tier text;

-- Soft constraint via CHECK so future tiers can be added without a
-- migration. 'unset' is the default for any lead that didn't come through
-- ManyChat or hasn't been qualified yet.
do $$
begin
  if not exists (
    select 1 from information_schema.check_constraints
    where constraint_name = 'leads_qualification_tier_chk'
  ) then
    alter table leads
      add constraint leads_qualification_tier_chk
      check (qualification_tier is null or qualification_tier in ('warm','cold','lurker','unset'));
  end if;
end$$;

create unique index if not exists leads_manychat_subscriber_idx
  on leads(manychat_subscriber_id)
  where manychat_subscriber_id is not null;

create index if not exists leads_qualification_tier_idx
  on leads(qualification_tier)
  where qualification_tier is not null;
