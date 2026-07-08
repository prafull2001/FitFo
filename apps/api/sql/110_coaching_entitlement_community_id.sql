-- Tie admin-minted claim codes to a specific coaching community (not just a coach).
-- Safe to re-run.

alter table public.coaching_entitlements
  add column if not exists community_id uuid
    references public.coaching_communities(id) on delete set null;

create index if not exists coaching_entitlements_community_idx
  on public.coaching_entitlements (community_id)
  where community_id is not null;

comment on column public.coaching_entitlements.community_id is
  'Target community for admin-minted claim codes. On redeem, the athlete is added to this community (when set).';
