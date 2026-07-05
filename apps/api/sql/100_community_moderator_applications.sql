-- Community moderator applications (public /community-moderator form on apps/web).
--
-- One row per submission. FitFo admins review these before granting moderation
-- access to coaching communities. Writes go through the backend service role;
-- RLS is deny-all (same pattern as exercise_suggestions / cancellation_feedback).

create extension if not exists pgcrypto;

create table if not exists public.community_moderator_applications (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  phone text,
  city text,
  country text,
  timezone text,
  fitfo_username text,
  instagram text,
  tiktok text,
  linkedin text,
  discord text,
  portfolio_url text,
  why_moderate text not null,
  fitness_background text not null,
  moderation_experience text not null,
  communities_involved text,
  hours_per_week text not null,
  preferred_hours text,
  reference_name text,
  reference_contact text,
  reference_relationship text,
  scenario_spam text not null,
  scenario_conflict text not null,
  scenario_harassment text not null,
  anything_else text,
  read_community_rules boolean not null default false,
  agree_guidelines boolean not null default false,
  status text not null default 'new'
    check (status in ('new', 'reviewing', 'approved', 'rejected')),
  admin_notes text,
  reviewed_at timestamptz,
  reviewed_by text,
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists community_moderator_applications_created_idx
  on public.community_moderator_applications (created_at desc);
create index if not exists community_moderator_applications_status_idx
  on public.community_moderator_applications (status, created_at desc);
create index if not exists community_moderator_applications_email_idx
  on public.community_moderator_applications (lower(email));

alter table if exists public.community_moderator_applications enable row level security;
