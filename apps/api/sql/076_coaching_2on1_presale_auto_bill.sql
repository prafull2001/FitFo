-- 2:1 presale: card save keeps the trialing subscription (auto-bills on launch).
-- Safe to re-run.

comment on column public.coaching_2on1_presale_leads.card_saved_at is
  'When Stripe presale checkout completed — card on file, $0 charged; $100/mo bills at launch.';
comment on column public.coaching_2on1_presale_leads.launch_subscription_id is
  'Stripe subscription id — created at presale card save (trialing until launch) or at manual launch checkout.';
