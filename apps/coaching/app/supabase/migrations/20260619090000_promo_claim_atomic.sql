-- QA P1: promo used_count increment was read-then-write (TOCTOU) so max_uses
-- could be exceeded under concurrency (comp codes redeemed twice). This does an
-- atomic conditional increment: it claims a use only if the code is still active
-- and under max_uses, returning the new count (NULL if it could not be claimed).
-- redeem-promo-code calls this BEFORE granting anything.
create or replace function claim_promo_use(p_id uuid) returns integer
language sql as $$
  update promo_codes
     set used_count = coalesce(used_count, 0) + 1
   where id = p_id
     and active = true
     and (max_uses is null or coalesce(used_count, 0) < max_uses)
  returning used_count;
$$;
