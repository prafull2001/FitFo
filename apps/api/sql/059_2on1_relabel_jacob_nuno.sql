-- Relabel every 2:1 presale signup to the Jacob & Nuno offer.
--
-- All current signups came from fitfo.app/coaching/jacob-and-nuno, but rows that
-- arrived without an explicit source fell back to the old '2on1-presale' default
-- (see 052). Collapse them all under 'jacob-and-nuno' so the admin blast UI shows
-- a single "Jacob And Nuno" offer. Idempotent: safe to re-run.

update public.coaching_2on1_presale_leads
set source = 'jacob-and-nuno'
where source is distinct from 'jacob-and-nuno';
