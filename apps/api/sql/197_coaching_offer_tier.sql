-- Coaching package tier: low_tier vs high_tier.
--
-- "high_tier" is the existing full 1:1 coaching experience (coach-reviewed
-- check-ins, chat, live). "low_tier" is the lighter, self-serve community
-- experience (the fitfo.app/demo flow). The mobile app branches its client
-- flow on this field once a coach marks a pricing package as low tier.
--
-- Everything that exists today defaults to high_tier so current members and
-- packages are unaffected.

alter table if exists public.coaching_offers
  add column if not exists tier text not null default 'high_tier'
    check (tier in ('low_tier', 'high_tier'));

create index if not exists coaching_offers_tier_idx
  on public.coaching_offers (tier);
