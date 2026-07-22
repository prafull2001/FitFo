-- Never surface "N-Week Muscle Builder" as a plan name. Use Coaching Community.
-- (Jacob/Nuno multi-tier names are handled separately in 189_.)

update public.coaching_offers
set
  name = 'Coaching Community',
  updated_at = now()
where active = true
  and name ~* 'muscle\s*builder';

update public.coaching_coach_onboarding
set
  offers = (
    select coalesce(
      jsonb_agg(
        case
          when coalesce(item.offer->>'name', '') ~* 'muscle\s*builder'
            or coalesce(item.offer->>'offer_name', '') ~* 'muscle\s*builder'
          then item.offer
            || jsonb_build_object(
              'name', 'Coaching Community',
              'offer_name', 'Coaching Community'
            )
          else item.offer
        end
        order by item.ordinality
      ),
      '[]'::jsonb
    )
    from jsonb_array_elements(coalesce(offers, '[]'::jsonb))
      with ordinality as item(offer, ordinality)
  ),
  coach_offer = case
    when coalesce(coach_offer->>'name', '') ~* 'muscle\s*builder'
      or coalesce(coach_offer->>'offer_name', '') ~* 'muscle\s*builder'
    then coach_offer
      || jsonb_build_object(
        'name', 'Coaching Community',
        'offer_name', 'Coaching Community'
      )
    else coach_offer
  end,
  updated_at = now()
where
  coalesce(offers::text, '') ~* 'muscle\s*builder'
  or coalesce(coach_offer::text, '') ~* 'muscle\s*builder';
