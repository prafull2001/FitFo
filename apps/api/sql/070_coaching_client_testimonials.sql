-- Client-submitted coach testimonials (member hub). One quote per client per coach.

create table if not exists public.coaching_client_testimonials (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id       uuid not null references public.coaching_clients(id) on delete cascade,
  profile_id      uuid not null,
  entitlement_id  uuid references public.coaching_entitlements(id) on delete set null,
  quote           text not null check (char_length(trim(quote)) >= 3),
  status          text not null default 'pending'
                    check (status in ('pending', 'published', 'rejected')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (client_id, coach_id)
);

create index if not exists coaching_client_testimonials_coach_idx
  on public.coaching_client_testimonials (coach_id, created_at desc);

create index if not exists coaching_client_testimonials_profile_idx
  on public.coaching_client_testimonials (profile_id, created_at desc);

comment on table public.coaching_client_testimonials is
  'Quotes submitted by coaching clients from the mobile hub. Coaches may publish to their sales page separately.';
