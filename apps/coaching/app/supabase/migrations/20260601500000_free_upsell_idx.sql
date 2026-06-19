-- Loop R8 (Priya, Engineer): the free-tier upsell-ready bucket scan
-- in me-cohort filters on `free_upsell_dismissed_until is null or
-- dismissed_until < now()`. As the clients table grows, that turns into
-- a seq scan on a hot path. Partial index covers the dismissed branch.

create index if not exists clients_free_upsell_idx
  on clients(free_upsell_dismissed_until)
 where free_upsell_dismissed_until is not null;
