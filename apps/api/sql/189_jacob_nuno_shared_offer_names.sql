-- Jacob & Nuno sell three clearly separated 2:1 products on both storefronts:
--   Community                    $30 / month
--   2:1 Coaching                $100 / month
--   Bundled 2:1 Coaching        $250 every 3 months ($300 regular value)
--
-- Update both onboarding drafts and any already-published catalog rows. Slugs
-- and row ids stay unchanged so existing checkout links/entitlements remain
-- valid. Safe to re-run.

with target_coaches as (
  select id
  from public.coaching_coaches
  where lower(handle) in (
    'jacob',
    'jacoboestreichercoaching',
    'jacoboestreichercoach',
    'nuno',
    'nunoliftz'
  )
), rewritten_drafts as (
  select
    onboarding.coach_id,
    jsonb_agg(
      case
        when lower(coalesce(item.offer->>'pricing_model', '')) in (
          'every_n_months', 'every', 'quarterly'
        )
          or coalesce(item.offer->>'billing_interval_count', '1') = '3'
          or lower(coalesce(item.offer->>'name', '')) = '24-week muscle builder'
        then item.offer || jsonb_build_object(
          'name', 'Bundled 2:1 Coaching',
          'price_cents', 25000,
          'pricing_model', 'every_n_months',
          'billing_interval_count', 3,
          'metadata', coalesce(item.offer->'metadata', '{}'::jsonb)
            || jsonb_build_object('compare_at_cents', 30000)
        )
        when coalesce(item.offer->>'price_cents', '') = '3000'
          or lower(coalesce(item.offer->>'name', '')) = 'programming and nutrition'
        then item.offer || jsonb_build_object(
          'name', 'Community',
          'price_cents', 3000,
          'pricing_model', 'monthly',
          'billing_interval_count', 1
        )
        when coalesce(item.offer->>'price_cents', '') = '10000'
          or lower(coalesce(item.offer->>'name', '')) = '8-week muscle builder'
        then item.offer || jsonb_build_object(
          'name', '2:1 Coaching',
          'price_cents', 10000,
          'pricing_model', 'monthly',
          'billing_interval_count', 1
        )
        else item.offer
      end
      order by item.ordinality
    ) as offers
  from public.coaching_coach_onboarding onboarding
  join target_coaches target on target.id = onboarding.coach_id
  cross join lateral jsonb_array_elements(coalesce(onboarding.offers, '[]'::jsonb))
    with ordinality as item(offer, ordinality)
  group by onboarding.coach_id
)
update public.coaching_coach_onboarding onboarding
set
  offers = rewritten.offers,
  offer_price_cents = 3000,
  updated_at = now()
from rewritten_drafts rewritten
where onboarding.coach_id = rewritten.coach_id;

with target_coaches as (
  select id
  from public.coaching_coaches
  where lower(handle) in (
    'jacob',
    'jacoboestreichercoaching',
    'jacoboestreichercoach',
    'nuno',
    'nunoliftz'
  )
)
update public.coaching_offers offer
set
  name = case
    when coalesce(offer.metadata->>'billing_interval_count', '1') = '3'
      or lower(offer.name) = '24-week muscle builder'
      or offer.amount_cents in (24900, 25000)
      then 'Bundled 2:1 Coaching'
    when offer.amount_cents = 3000
      or lower(offer.name) = 'programming and nutrition'
      then 'Community'
    when offer.amount_cents = 10000
      or lower(offer.name) = '8-week muscle builder'
      then '2:1 Coaching'
    else offer.name
  end,
  amount_cents = case
    when coalesce(offer.metadata->>'billing_interval_count', '1') = '3'
      or lower(offer.name) = '24-week muscle builder'
      or offer.amount_cents in (24900, 25000)
      then 25000
    else offer.amount_cents
  end,
  metadata = case
    when coalesce(offer.metadata->>'billing_interval_count', '1') = '3'
      or lower(offer.name) = '24-week muscle builder'
      or offer.amount_cents in (24900, 25000)
      then coalesce(offer.metadata, '{}'::jsonb)
        || jsonb_build_object(
          'billing_interval_count', 3,
          'compare_at_cents', 30000
        )
    else offer.metadata
  end,
  updated_at = now()
from target_coaches target
where offer.coach_id = target.id
  and offer.active = true;
