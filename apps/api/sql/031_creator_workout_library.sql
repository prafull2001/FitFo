-- Admin-curated creator workout library.
--
-- This powers the admin pipeline: paste creator video links → scrape →
-- AI-parse into a workout → auto-tag → review/approve. It is intentionally
-- separate from the per-user `ingestion_jobs` / `workouts` tables (those are
-- private user imports) and from the `content_chunks` corpus (that's RAG text,
-- not runnable workouts). Like the corpus, this is admin-owned, public-read-
-- when-approved content.
--
-- Reuses the existing `creators` table from 011_creator_corpus.sql.

-- Give creators an optional avatar for the admin list + future mobile display.
alter table public.creators
  add column if not exists avatar_url text;

-- ─── library_workouts ───────────────────────────────────────────────────
-- One row per ingested video. A row is created up-front in `queued` state by
-- the batch endpoint, then a Celery worker fills it in (transcript, plan,
-- thumbnail, tags) and flips processing_status to `ready`. Approval is a
-- separate axis so an admin reviews `ready` rows before they go live.
create table if not exists public.library_workouts (
  id uuid primary key default gen_random_uuid(),
  -- Nullable: a batch can be ingested before a creator is assigned, or the
  -- scraped owner may not match a known creator. Admin can assign in review.
  creator_id uuid references public.creators (id) on delete set null,
  source_url text not null,
  platform text not null,            -- tiktok | instagram
  platform_video_id text,            -- filled once resolved; powers idempotency
  title text,
  plan jsonb,                        -- workout_parser output
  transcript text,                   -- raw, reusable
  caption text,
  -- Poster frame grabbed from the video, stored in the raw-media bucket. The
  -- API computes a fresh signed URL from this path on read (signed URLs
  -- expire, so the path is the source of truth). thumbnail_url is an optional
  -- manual / external override set in review.
  thumbnail_path text,
  thumbnail_url text,
  workout_type text,
  muscle_groups text[] not null default '{}',
  goals text[] not null default '{}',
  equipment text[] not null default '{}',
  -- queued | fetching | transcribing | parsing | ready | failed
  processing_status text not null default 'queued',
  -- pending | needs_review | approved | rejected
  approval_status text not null default 'pending',
  error text,
  reviewer_notes text,
  provider_meta jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Idempotency: re-pasting a link never creates a duplicate. Partial unique
  -- so many rows can sit in `queued` with a null platform_video_id before the
  -- worker resolves them.
  constraint library_workouts_processing_chk
    check (processing_status in ('queued','fetching','transcribing','parsing','ready','failed')),
  constraint library_workouts_approval_chk
    check (approval_status in ('pending','needs_review','approved','rejected')),
  -- Same locked taxonomies as content_chunks (workout_parser.py / tagging.py).
  constraint library_workouts_muscle_groups_chk
    check (muscle_groups <@ array['chest','back','shoulders','arms','legs']::text[]),
  constraint library_workouts_goals_chk
    check (goals <@ array['hypertrophy','strength','fat_loss','endurance','mobility','mindset','recovery']::text[])
);

-- Idempotency index: unique per (platform, platform_video_id) but only once
-- resolved, so concurrent queued rows with null ids don't collide.
create unique index if not exists library_workouts_platform_video_uidx
  on public.library_workouts (platform, platform_video_id)
  where platform_video_id is not null;

create index if not exists library_workouts_creator_idx
  on public.library_workouts (creator_id, created_at desc);
create index if not exists library_workouts_processing_status_idx
  on public.library_workouts (processing_status, created_at desc);
create index if not exists library_workouts_approval_status_idx
  on public.library_workouts (approval_status, created_at desc);
create index if not exists library_workouts_muscle_groups_gin_idx
  on public.library_workouts using gin (muscle_groups);
create index if not exists library_workouts_goals_gin_idx
  on public.library_workouts using gin (goals);

-- Reuse the corpus updated_at trigger function (defined in 011).
drop trigger if exists library_workouts_set_updated_at on public.library_workouts;
create trigger library_workouts_set_updated_at
before update on public.library_workouts
for each row
execute function public.set_corpus_updated_at();

-- ─── RLS ────────────────────────────────────────────────────────────────
-- Admin-owned: all access is via the service role from the backend. No anon /
-- authenticated policies = deny-all for those roles. When we wire the mobile
-- app, add a policy that reads only approval_status='approved' rows.
alter table if exists public.library_workouts enable row level security;
