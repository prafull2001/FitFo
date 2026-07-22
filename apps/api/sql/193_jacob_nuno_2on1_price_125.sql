-- Jacob & Nuno 2:1 Coaching: $100/mo → $125/mo.
-- Also bumps Bundled compare_at to 3×$125 ($375) and strips DM/chat-ish
-- marketing lines from saved landing_copy so storefronts stop promising chat.
-- Safe to re-run.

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
          or lower(coalesce(item.offer->>'name', '')) in (
            '24-week muscle builder',
            'bundled 2:1 coaching'
          )
        then item.offer || jsonb_build_object(
          'name', 'Bundled 2:1 Coaching',
          'price_cents', 25000,
          'pricing_model', 'every_n_months',
          'billing_interval_count', 3,
          'metadata', coalesce(item.offer->'metadata', '{}'::jsonb)
            || jsonb_build_object('compare_at_cents', 37500)
        )
        when coalesce(item.offer->>'price_cents', '') in ('10000', '12500')
          or lower(coalesce(item.offer->>'name', '')) in (
            '8-week muscle builder',
            '2:1 coaching'
          )
        then item.offer || jsonb_build_object(
          'name', '2:1 Coaching',
          'price_cents', 12500,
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
  amount_cents = case
    when coalesce(offer.metadata->>'billing_interval_count', '1') = '3'
      or lower(offer.name) in ('24-week muscle builder', 'bundled 2:1 coaching')
      or offer.amount_cents in (24900, 25000)
      then 25000
    when offer.amount_cents in (10000, 12500)
      or lower(offer.name) in ('8-week muscle builder', '2:1 coaching')
      then 12500
    else offer.amount_cents
  end,
  metadata = case
    when coalesce(offer.metadata->>'billing_interval_count', '1') = '3'
      or lower(offer.name) in ('24-week muscle builder', 'bundled 2:1 coaching')
      or offer.amount_cents in (24900, 25000)
      then coalesce(offer.metadata, '{}'::jsonb)
        || jsonb_build_object(
          'billing_interval_count', 3,
          'compare_at_cents', 37500
        )
    else offer.metadata
  end,
  -- Clear stale $100 Stripe Price ids so the next sync/create uses $125.
  stripe_price_id = case
    when offer.amount_cents = 10000
      or lower(offer.name) in ('8-week muscle builder', '2:1 coaching')
      then null
    else offer.stripe_price_id
  end,
  updated_at = now()
from target_coaches target
where offer.coach_id = target.id
  and offer.active = true;

-- Drop chat/DM-ish bullets from saved landing_copy so published pages match
-- the new defaults (check-ins + plan updates, not coach DMs).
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
), scrubbed as (
  select
    onboarding.coach_id,
    case
      when jsonb_typeof(onboarding.coach_public_profile->'landing_copy') <> 'object'
        then onboarding.coach_public_profile
      else
        jsonb_set(
          jsonb_set(
            onboarding.coach_public_profile,
            '{landing_copy,pricing_includes}',
            coalesce(
              (
                select jsonb_agg(to_jsonb(line))
                from jsonb_array_elements_text(
                  coalesce(
                    onboarding.coach_public_profile->'landing_copy'->'pricing_includes',
                    '[]'::jsonb
                  )
                ) as line
                where lower(line) !~ '(direct support|writes back|coach chat|\mdm\M|direct message|chat with|hear from)'
              ),
              '[]'::jsonb
            ),
            true
          ),
          '{landing_copy,record_bullets}',
          coalesce(
            (
              select jsonb_agg(to_jsonb(line))
              from jsonb_array_elements_text(
                coalesce(
                  onboarding.coach_public_profile->'landing_copy'->'record_bullets',
                  '[]'::jsonb
                )
              ) as line
              where lower(line) !~ '(direct support|writes back|coach chat|\mdm\M|direct message|chat with|hear from)'
            ),
            '[]'::jsonb
          ),
          true
        )
    end as coach_public_profile
  from public.coaching_coach_onboarding onboarding
  join target_coaches target on target.id = onboarding.coach_id
)
update public.coaching_coach_onboarding onboarding
set
  coach_public_profile = scrubbed.coach_public_profile,
  updated_at = now()
from scrubbed
where onboarding.coach_id = scrubbed.coach_id
  and onboarding.coach_public_profile is distinct from scrubbed.coach_public_profile;
