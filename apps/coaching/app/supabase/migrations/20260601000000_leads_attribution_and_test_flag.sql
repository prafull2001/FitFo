-- Round 2 panel additions:
--   1. referral_source, free-text where-did-you-hear-about-us answer,
--      captured optionally on the lead-capture form. Lets the per-channel
--      payback tracker (60-90d item) attribute leads back to source.
--   2. auto_test, boolean flag so we can mark smoke-test / audit leads
--      and exclude them from real funnel analytics + cohort counts.

alter table leads
  add column if not exists referral_source text,
  add column if not exists auto_test boolean not null default false;

-- Index lets the funnel analytics view filter auto_test=false cheaply.
create index if not exists leads_auto_test_idx on leads(auto_test) where auto_test = false;

-- Backfill: any lead whose email or name matches obvious smoke patterns
-- gets auto_test=true so the funnel rebuilds clean from this point forward.
-- Status is only changed if it's still in an open state, we don't
-- overwrite a real conversion that happened to match a pattern.
update leads
   set auto_test = true,
       status    = case when status in ('new','contacted','qualifier_started','qualifier_completed','booked')
                        then 'closed_lost'
                        else status end
 where auto_test = false
   and (
       lower(coalesce(email, '')) ~ '(test|smoke|audit|tester|playbook|magnet[_-]?test|e@g\.com|yourapp\.com)'
    or lower(coalesce(name,  '')) ~ '(audit test|smoke test|ig tester|playbook tester|magnet test)'
   );
