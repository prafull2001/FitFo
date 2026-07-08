-- Coach partner applications (public /coaching/apply form on apps/web).
--
-- Creators/coaches apply to bring their community to FitFo. FitFo admins review
-- these before inviting someone to claim a handle and onboard. Writes go through
-- the backend service role; RLS is deny-all.

create extension if not exists pgcrypto;

create table if not exists public.coach_partner_applications (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  phone text,
  instagram text not null,
  tiktok text,
  youtube text,
  website_url text,
  niche text not null,
  community_size text not null,
  current_monetization text,
  why_fitfo text not null,
  community_plan text not null,
  anything_else text,
  agree_terms boolean not null default false,
  status text not null default 'new'
    check (status in ('new', 'reviewing', 'approved', 'rejected')),
  admin_notes text,
  reviewed_at timestamptz,
  reviewed_by text,
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists coach_partner_applications_created_idx
  on public.coach_partner_applications (created_at desc);
create index if not exists coach_partner_applications_status_idx
  on public.coach_partner_applications (status, created_at desc);
create index if not exists coach_partner_applications_email_idx
  on public.coach_partner_applications (lower(email));

alter table if exists public.coach_partner_applications enable row level security;
