-- Hide internal / test coaches from the mobile Discover feed while keeping
-- them active for Coach Hub login, claim codes, chat, and lives.
--
-- Safe to re-run.

alter table public.coaching_coaches
  add column if not exists listed_in_discover boolean not null default true;

comment on column public.coaching_coaches.listed_in_discover is
  'When false, coach is omitted from GET /coaching/coaches (Discover). Login and claim codes still work.';

create index if not exists coaching_coaches_listed_in_discover_idx
  on public.coaching_coaches (listed_in_discover)
  where listed_in_discover = true and active = true;
