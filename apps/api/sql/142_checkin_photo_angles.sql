-- Document angled progress-photo shape on weekly check-ins.
-- photo_urls remains jsonb; new submissions store
--   [{"url":"...","angle":"front"|"side"|"back"}, ...]
-- Legacy bare string URLs are still accepted on read.

comment on column public.coaching_checkins.photo_urls is
  'Progress photos for the week. Prefer [{"url","angle"}] with angle in (front,side,back). Legacy string URL arrays are still readable.';
