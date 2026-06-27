-- Creator data-ingestion pipeline (V1, one creator at a time).
--
-- A fresh, parallel pipeline that takes one creator's TikTok handle, scrapes
-- their videos, and runs each new video through sequential processing
-- (download -> transcribe -> classify -> extract -> generate) until generated
-- content lands in a review queue.
--
-- This is intentionally separate from the corpus tables (content_sources /
-- content_chunks in 011_creator_corpus.sql): those power chatbot retrieval;
-- these power admin-facing content generation (workout drafts, community
-- posts, ...). Both key off the shared `public.creators` table so a creator's
-- identity is the same across systems.
--
-- Postgres is the source of truth; the admin dashboard reads these tables to
-- show live pipeline state. RLS is deny-all — every write goes through the
-- backend service role.

create extension if not exists pgcrypto;

-- Reuse the corpus updated_at trigger fn if it already exists; (re)define it so
-- this migration is self-contained when applied in isolation.
create or replace function public.set_corpus_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ─── creator_sources ─────────────────────────────────────────────────────
-- One row per ingestion source for a creator (V1: a single TikTok profile).
create table if not exists public.creator_sources (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.creators (id) on delete cascade,
  platform text not null,
  source_type text not null,            -- 'profile' (V1)
  source_value text not null,           -- '@jessefitness'
  sync_enabled boolean not null default true,
  last_synced_at timestamptz,
  backfill_completed boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (creator_id, platform, source_type, source_value)
);

create index if not exists creator_sources_creator_idx
  on public.creator_sources (creator_id);

drop trigger if exists creator_sources_set_updated_at on public.creator_sources;
create trigger creator_sources_set_updated_at
before update on public.creator_sources
for each row
execute function public.set_corpus_updated_at();

-- ─── creator_sync_runs ───────────────────────────────────────────────────
-- One row every time we sync one creator. Powers the live "Sync running…"
-- progress panel on the dashboard.
create table if not exists public.creator_sync_runs (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.creators (id) on delete cascade,
  source_id uuid not null references public.creator_sources (id) on delete cascade,
  platform text not null,
  mode text not null,                   -- 'recent' | 'backfill'
  status text not null default 'queued',
  current_stage text,
  items_found int not null default 0,
  items_created int not null default 0,
  items_updated int not null default 0,
  items_failed int not null default 0,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  constraint creator_sync_runs_status_chk
    check (status in ('queued', 'running', 'completed', 'failed')),
  constraint creator_sync_runs_stage_chk
    check (
      current_stage is null
      or current_stage in (
        'scraping', 'saving_metadata', 'queueing_processing', 'completed', 'failed'
      )
    )
);

create index if not exists creator_sync_runs_creator_idx
  on public.creator_sync_runs (creator_id, created_at desc);

-- ─── content_items ───────────────────────────────────────────────────────
-- One row per scraped TikTok. The scrape job only writes metadata here; the
-- per-video processing job advances `current_stage` through the pipeline.
create table if not exists public.content_items (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.creators (id) on delete cascade,
  source_id uuid references public.creator_sources (id) on delete set null,
  platform text not null,
  external_id text not null,            -- stable TikTok video id (de-dupe key)
  url text,
  caption text,
  posted_at timestamptz,
  thumbnail_url text,
  view_count bigint,
  like_count bigint,
  comment_count bigint,
  share_count bigint,
  favorite_count bigint,
  hashtags text[] not null default '{}',
  music_metadata jsonb,
  raw_json jsonb,
  -- lifecycle status: discovered | processing | needs_review | failed
  status text not null default 'discovered',
  -- discovered -> asset_downloading -> asset_stored -> transcribing ->
  -- classifying -> extracting_knowledge -> generating_content -> needs_review
  -- (+ failed)
  current_stage text not null default 'discovered',
  error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Idempotency: re-running a sync never creates a duplicate video.
  unique (creator_id, platform, external_id)
);

create index if not exists content_items_creator_idx
  on public.content_items (creator_id, created_at desc);
create index if not exists content_items_stage_idx
  on public.content_items (current_stage);
create index if not exists content_items_status_idx
  on public.content_items (status);

drop trigger if exists content_items_set_updated_at on public.content_items;
create trigger content_items_set_updated_at
before update on public.content_items
for each row
execute function public.set_corpus_updated_at();

-- ─── content_assets ──────────────────────────────────────────────────────
-- Pointer rows for media derived from a content item (the downloadable video
-- URL, extracted audio, thumbnail). We do not persist raw video bytes — these
-- are short-lived source pointers used by the processing job.
create table if not exists public.content_assets (
  id uuid primary key default gen_random_uuid(),
  content_item_id uuid not null references public.content_items (id) on delete cascade,
  kind text not null,                   -- 'video' | 'audio' | 'thumbnail'
  storage_path text,
  source_url text,
  byte_size bigint,
  duration_seconds numeric,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists content_assets_item_idx
  on public.content_assets (content_item_id);

-- ─── content_processing_jobs ─────────────────────────────────────────────
-- One row per processing stage attempt. Gives the dashboard a per-stage audit
-- trail and lets "Retry failed" re-run from the last failure.
create table if not exists public.content_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  content_item_id uuid not null references public.content_items (id) on delete cascade,
  stage text not null,
  status text not null default 'queued',  -- queued | running | completed | failed
  attempts int not null default 0,
  error_message text,
  celery_task_id text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  constraint content_processing_jobs_status_chk
    check (status in ('queued', 'running', 'completed', 'failed'))
);

create index if not exists content_processing_jobs_item_idx
  on public.content_processing_jobs (content_item_id, created_at desc);

-- ─── generated_content ───────────────────────────────────────────────────
-- The review queue. One row per generated artifact derived from a video.
create table if not exists public.generated_content (
  id uuid primary key default gen_random_uuid(),
  content_item_id uuid not null references public.content_items (id) on delete cascade,
  creator_id uuid not null references public.creators (id) on delete cascade,
  -- workout_draft | community_post | exercise_cue | faq_answer | sales_post
  kind text not null,
  title text,
  body jsonb not null default '{}'::jsonb,
  status text not null default 'needs_review',  -- needs_review | approved | rejected
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint generated_content_status_chk
    check (status in ('needs_review', 'approved', 'rejected'))
);

create index if not exists generated_content_creator_idx
  on public.generated_content (creator_id, created_at desc);
create index if not exists generated_content_item_idx
  on public.generated_content (content_item_id);
create index if not exists generated_content_status_idx
  on public.generated_content (status);

drop trigger if exists generated_content_set_updated_at on public.generated_content;
create trigger generated_content_set_updated_at
before update on public.generated_content
for each row
execute function public.set_corpus_updated_at();

-- ─── RLS ─────────────────────────────────────────────────────────────────
-- Admin-owned, backend-only. Deny-all for anon/authenticated; the service
-- role bypasses RLS so every read/write flows through the API.
alter table if exists public.creator_sources enable row level security;
alter table if exists public.creator_sync_runs enable row level security;
alter table if exists public.content_items enable row level security;
alter table if exists public.content_assets enable row level security;
alter table if exists public.content_processing_jobs enable row level security;
alter table if exists public.generated_content enable row level security;
