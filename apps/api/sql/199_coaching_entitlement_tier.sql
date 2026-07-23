-- Coaching entitlement tier: pin the low_tier / high_tier flow onto the grant
-- itself, not just the offer it points at.
--
-- The mobile app branches a client into the low_tier (self-serve community) vs
-- high_tier (full 1:1) flow. Until now that signal lived only on the resolved
-- coaching_offer (see 197_coaching_offer_tier.sql), so a low_tier access code
-- silently fell back to high_tier whenever the coach had no *published* low_tier
-- offer to resolve to. Storing the coach's chosen tier directly on the
-- entitlement makes the code's flow deterministic regardless of offer state.
--
-- Null means "defer to the offer / legacy default (high_tier)", so existing
-- grants are unaffected.

alter table if exists public.coaching_entitlements
  add column if not exists tier text
    check (tier in ('low_tier', 'high_tier'));

create index if not exists coaching_entitlements_tier_idx
  on public.coaching_entitlements (tier);
