-- Backfill: tag existing 2:1 presale signups with their offer.
--
-- Until now every signup at fitfo.app/coaching/jacob-and-nuno was stored with
-- source = '2on1-presale' (the old default). Those were all the Jacob & Nuno
-- page, so relabel them to 'jacob-and-nuno' to match the per-offer tagging the
-- page now sends. New offers (e.g. a second 2:1 page) carry their own slug.

update public.coaching_2on1_presale_leads
set source = 'jacob-and-nuno'
where source = '2on1-presale' or source is null;
