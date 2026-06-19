-- 2026-06-05 post-pivot: add coach meta columns the SettingsPanel writes.
-- BrandCard, GroupCallCard, ContactLinksCard need real columns to persist into.
-- Without these, set-coach-meta would have nothing to UPDATE and the SPA cards
-- would fake-save (the exact regression we just shipped a fix for).

alter table coaches
  add column if not exists brand_name text,
  add column if not exists cal_com_group_call_url text,
  add column if not exists manychat_link text,
  add column if not exists fireflies_webhook_url text;

comment on column coaches.brand_name is
  'Display brand name override. Falls back to the SPA BRAND_NAME constant when null.';

comment on column coaches.cal_com_group_call_url is
  'Cal.com URL for the weekly recurring group call. Replaces the dropped cal_com_discovery_url + cal_com_one_on_one_url.';

comment on column coaches.manychat_link is
  'Coach ManyChat instance URL or onboarding link. Surfaced in coach Settings only.';

comment on column coaches.fireflies_webhook_url is
  'Fireflies webhook URL for meeting-notes intake. Surfaced in coach Settings only.';

-- Backfill Jacob's brand_name to match the current placeholder so the Settings
-- card shows a sensible default until he picks a real brand.
update coaches
  set brand_name = coalesce(brand_name, 'Jacob''s Coaching')
where handle = 'jacob';
