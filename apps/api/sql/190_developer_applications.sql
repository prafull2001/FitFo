-- Developer recruiting intake from fitfo.app/developer-application.
-- Resumes and uploaded videos are private and are only exposed to authenticated
-- admins by short-lived signed URLs.

create extension if not exists pgcrypto;

create table if not exists public.developer_applications (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  phone text not null,
  age integer not null check (age between 13 and 100),
  school text not null,
  github_url text,
  portfolio_url text,
  linkedin_url text,
  instagram_url text,
  video_url text,
  video_path text,
  video_filename text,
  video_content_type text,
  video_size_bytes bigint,
  video_uploaded_at timestamptz,
  resume_path text not null,
  resume_filename text not null,
  resume_content_type text not null,
  agree_review boolean not null default false,
  status text not null default 'new'
    check (status in ('new', 'reviewing', 'interview', 'rejected')),
  admin_notes text,
  reviewed_at timestamptz,
  reviewed_by text,
  ai_score integer check (ai_score between 0 and 100),
  ai_recommendation text check (
    ai_recommendation in (
      'strong_interview',
      'interview',
      'further_review',
      'not_enough_evidence'
    )
  ),
  ai_summary text,
  ai_strengths jsonb,
  ai_concerns jsonb,
  ai_model text,
  ai_reviewed_at timestamptz,
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists developer_applications_created_idx
  on public.developer_applications (created_at desc);
create index if not exists developer_applications_status_idx
  on public.developer_applications (status, created_at desc);
create index if not exists developer_applications_email_idx
  on public.developer_applications (lower(email));

alter table if exists public.developer_applications enable row level security;

-- Keep repeat runs forward-compatible if the base table was created before AI
-- review fields were added to this migration.
alter table public.developer_applications
  add column if not exists phone text,
  alter column video_url drop not null,
  add column if not exists video_path text,
  add column if not exists video_filename text,
  add column if not exists video_content_type text,
  add column if not exists video_size_bytes bigint,
  add column if not exists video_uploaded_at timestamptz,
  add column if not exists ai_score integer check (ai_score between 0 and 100),
  add column if not exists ai_recommendation text check (
    ai_recommendation in (
      'strong_interview',
      'interview',
      'further_review',
      'not_enough_evidence'
    )
  ),
  add column if not exists ai_summary text,
  add column if not exists ai_strengths jsonb,
  add column if not exists ai_concerns jsonb,
  add column if not exists ai_model text,
  add column if not exists ai_reviewed_at timestamptz;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'developer-applications',
  'developer-applications',
  false,
  10485760,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Intro videos upload directly from the browser using TUS resumable uploads.
-- Keep the default compatible with Supabase Free's 50 MB global object limit.
-- Paid projects can raise this bucket after increasing the global Storage limit.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'developer-application-videos',
  'developer-application-videos',
  false,
  52428800,
  array[
    'video/mp4',
    'video/quicktime',
    'video/x-m4v',
    'video/webm',
    'video/x-msvideo',
    'video/mpeg',
    'video/3gpp'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
