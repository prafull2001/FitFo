-- Commas checkout status-poll performance.
--
-- The success page polls GET /coaching/checkout/status?session_id=cmref_...
-- every 1.5s per buyer; the cmref_ branch resolves the minted access code by
-- filtering coaching_2on1_presale_leads on stripe_checkout_session_id, which
-- had no index (only commas_checkout_session_id got one in 198 — a column the
-- hot path never queries). Sequential scans per poll add up under load.

create index if not exists coaching_2on1_leads_session_ref_idx
  on public.coaching_2on1_presale_leads (stripe_checkout_session_id);
