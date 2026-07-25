-- Optional progress photos on the light daily check-in (same shape as weekly hub).
-- Safe to re-run.

alter table public.coaching_daily_checkins
  add column if not exists photo_urls jsonb;

comment on column public.coaching_daily_checkins.photo_urls is
  'Optional progress photos [{url, angle?}]. Legacy photo_url kept for single-image rows.';
