-- Jacob & Nuno negotiated 92/8 split: coaches keep 92%, FitFo keeps 8% to
-- cover Stripe/processing. Default for everyone else remains 70/30 (3000 bps).
update public.coaching_coaches
  set platform_fee_bps = 800
  where lower(handle) in (
    'jacoboestreichercoaching',
    'nunoliftz',
    'jacob',
    'nuno'
  );
