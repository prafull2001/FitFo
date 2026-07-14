-- Store approximate client IP on referral clicks/events for interaction review.

alter table public.coaching_referral_clicks
  add column if not exists ip_address text;

alter table public.coaching_referral_events
  add column if not exists ip_address text;

create index if not exists coaching_referral_clicks_ip_time_idx
  on public.coaching_referral_clicks (ip_address, clicked_at desc)
  where ip_address is not null;

create index if not exists coaching_referral_events_ip_time_idx
  on public.coaching_referral_events (ip_address, created_at desc)
  where ip_address is not null;
