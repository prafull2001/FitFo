-- Loop R5 review (Mike): the free-tier upsell bucket stops being trustworthy
-- if there's no way to dismiss a client who's not going to convert. Without
-- a skip, every "no" becomes a fake-contacted entry that pollutes analytics.
-- This column lets the coach hide a free client from the bucket for 90 days
-- without lying about having contacted them.

alter table clients
  add column if not exists free_upsell_dismissed_until timestamptz;
