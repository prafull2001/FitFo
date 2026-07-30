-- Creator Brain part 2: topic-tagged knowledge, a safe backfill checkpoint,
-- a structured creator profile, and tone examples.
--
-- Builds on 210_creator_brain_ingestion.sql. Additive only — nothing here
-- changes an existing key or constraint.
--
-- Design notes worth keeping:
--   * `topic` is a NEW column beside the existing `chunk_type`, not a
--     replacement. chunk_type's CHECK constraint is relied on by the admin
--     chatbot (011); widening it would be a breaking change, and the two
--     taxonomies answer different questions ("what kind of statement is this"
--     vs "what subject is it about").
--   * The backfill checkpoint lives on creator_sources so it is per
--     (creator, platform) — an Instagram backfill and a TikTok backfill
--     advance independently.

create extension if not exists pgcrypto;
create extension if not exists vector;


-- ─── 1. Chunk knowledge metadata ─────────────────────────────────────────
-- Retrieval quality depends on being able to filter by subject and prefer
-- material the audience actually responded to.

alter table public.content_chunks
  add column if not exists topic        text,
  -- Denormalized from content_sources so retrieval can rank/filter without a
  -- join back through the source row.
  add column if not exists posted_at    timestamptz,
  -- Parent video's engagement at ingest time. A cue from a 2M-view video is
  -- better evidence of what the creator actually stands behind than one from a
  -- 200-view video.
  add column if not exists engagement   int,
  -- True when the text is the creator's own words (transcript, caption, or
  -- their own comment reply). False for audience material.
  add column if not exists is_creator_authored boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'content_chunks_topic_chk'
  ) then
    alter table public.content_chunks
      add constraint content_chunks_topic_chk
      check (
        topic is null
        or topic in (
          'training_principles',
          'exercise_technique',
          'nutrition_beliefs',
          'progression_rules',
          'common_mistakes',
          'motivation',
          'injury_advice',
          'opinions',
          'faq'
        )
      );
  end if;
end $$;

create index if not exists content_chunks_topic_idx
  on public.content_chunks (topic);
create index if not exists content_chunks_creator_authored_idx
  on public.content_chunks (is_creator_authored, topic);

comment on column public.content_chunks.topic is
  'Subject taxonomy for Creator Brain retrieval. Orthogonal to chunk_type, which classifies the KIND of statement.';


-- ─── 2. Backfill checkpoint ──────────────────────────────────────────────
-- The daily job must never guess where it stopped, and must never advance the
-- cursor past a batch that partially failed — that would skip those videos
-- forever.

alter table public.creator_sources
  add column if not exists last_processed_video_id  text,
  add column if not exists last_processed_posted_at timestamptz,
  add column if not exists backfill_complete        boolean not null default false,
  -- Rolling daily quota. Reset when quota_date rolls over rather than by a
  -- separate cron, so a missed day can't grant double quota.
  add column if not exists daily_quota_used         int not null default 0,
  add column if not exists daily_quota_date         date,
  add column if not exists last_batch_started_at    timestamptz,
  add column if not exists last_batch_finished_at   timestamptz,
  -- Consecutive runs that discovered nothing new; lets us declare a backfill
  -- finished without trusting a single empty page.
  add column if not exists empty_run_streak         int not null default 0;

comment on column public.creator_sources.last_cursor is
  'Scraper pagination cursor from the last SUCCESSFUL batch. Advanced only after a batch completes, so a mid-batch failure re-reads rather than skips.';
comment on column public.creator_sources.backfill_complete is
  'True once the scraper stops returning unseen videos. Later runs only look for new posts.';


-- ─── 3. Per-video retry bookkeeping ──────────────────────────────────────
-- A failed video goes back in the queue with backoff instead of blocking the
-- batch or being retried in a tight loop forever.

alter table public.content_items
  add column if not exists process_attempts int not null default 0,
  add column if not exists next_retry_at    timestamptz,
  add column if not exists last_error_stage text,
  add column if not exists scraped_at       timestamptz,
  add column if not exists embedded_at      timestamptz,
  -- Count of comments captured for this video (the transcript itself lives in
  -- content_sources, which stays the single source of truth for text).
  add column if not exists comments_scraped int not null default 0;

create index if not exists content_items_retry_idx
  on public.content_items (creator_id, next_retry_at);

comment on column public.content_items.process_attempts is
  'Incremented per processing attempt. Past a ceiling the video is parked rather than retried forever.';


-- ─── 4. Structured creator profile ───────────────────────────────────────
-- Embeddings give the agent facts; they do not give it a coherent philosophy or
-- a voice. This table holds the distilled, continuously-updated profile that
-- goes into the agent's system instructions.
--
-- One row per creator. `knowledge` and `tone` are kept in separate columns
-- because they are regenerated on different cadences and from different
-- evidence — knowledge from what the creator says, tone from how they say it.

create table if not exists public.creator_brain_profiles (
  creator_id        uuid primary key references public.creators (id) on delete cascade,
  coach_id          uuid,
  handle            text,
  -- {core_beliefs[], training_methodology, nutrition_methodology,
  --  exercise_preferences[], progression_system, disagrees_with[]}
  knowledge         jsonb not null default '{}'::jsonb,
  -- {common_phrases[], communication_style, tone, response_length,
  --  confidence_level, humor, directness, analogies, rules[]}
  tone              jsonb not null default '{}'::jsonb,
  -- {never_claim[], refer_out[], disclaimers[]}
  safety_boundaries jsonb not null default '{}'::jsonb,
  -- Corpus size the profile was built from — lets the UI say "built from 240
  -- videos" and lets us decide when a rebuild is worthwhile.
  videos_analyzed   int not null default 0,
  chunks_analyzed   int not null default 0,
  knowledge_built_at timestamptz,
  tone_built_at      timestamptz,
  created_at        timestamptz not null default timezone('utc', now()),
  updated_at        timestamptz not null default timezone('utc', now())
);

drop trigger if exists creator_brain_profiles_set_updated_at
  on public.creator_brain_profiles;
create trigger creator_brain_profiles_set_updated_at
before update on public.creator_brain_profiles
for each row
execute function public.set_corpus_updated_at();

comment on table public.creator_brain_profiles is
  'Distilled creator philosophy + voice model. Feeds the agent system prompt; regenerable from the corpus.';


-- ─── 5. Tone examples ────────────────────────────────────────────────────
-- (question, evidence, ideal answer) triples. Few-shot examples move tone far
-- more than more transcripts do, because they show the model the SHAPE of a
-- good answer rather than describing it.
--
-- Sourced two ways:
--   'creator_reply' — mined from a real audience question + the creator's own
--                     reply. Ground truth; highest value.
--   'synthesized'   — generated from retrieved evidence + the tone profile,
--                     then optionally approved by the coach.

create table if not exists public.creator_tone_examples (
  id             uuid primary key default gen_random_uuid(),
  creator_id     uuid not null references public.creators (id) on delete cascade,
  question       text not null,
  answer         text not null,
  -- Chunk ids / comment ids the answer was grounded in.
  evidence       jsonb not null default '[]'::jsonb,
  topic          text,
  source         text not null default 'synthesized',
  -- Real creator replies outrank synthesized ones when selecting few-shots.
  quality_score  real not null default 0.5,
  approved       boolean not null default false,
  created_at     timestamptz not null default timezone('utc', now()),
  updated_at     timestamptz not null default timezone('utc', now()),
  constraint creator_tone_examples_source_chk
    check (source in ('creator_reply', 'synthesized', 'coach_written')),
  -- Same question twice per creator is a data bug, not two examples.
  unique (creator_id, question)
);

create index if not exists creator_tone_examples_creator_idx
  on public.creator_tone_examples (creator_id, quality_score desc);
create index if not exists creator_tone_examples_topic_idx
  on public.creator_tone_examples (creator_id, topic);

drop trigger if exists creator_tone_examples_set_updated_at
  on public.creator_tone_examples;
create trigger creator_tone_examples_set_updated_at
before update on public.creator_tone_examples
for each row
execute function public.set_corpus_updated_at();


-- ─── 6. Audience FAQ clusters ────────────────────────────────────────────
-- What the audience keeps asking, mined from comments. Drives content ideas and
-- gives the agent a head start on common questions. Audience material only —
-- never treated as the creator's own belief.

create table if not exists public.creator_audience_faqs (
  id            uuid primary key default gen_random_uuid(),
  creator_id    uuid not null references public.creators (id) on delete cascade,
  question      text not null,
  -- How many distinct comments landed in this cluster.
  ask_count     int not null default 1,
  topic         text,
  -- Verbatim example comments, for the coach to see the real phrasing.
  examples      jsonb not null default '[]'::jsonb,
  -- True once the creator's own content answers it (via retrieval).
  answered_by_creator boolean not null default false,
  created_at    timestamptz not null default timezone('utc', now()),
  updated_at    timestamptz not null default timezone('utc', now()),
  unique (creator_id, question)
);

create index if not exists creator_audience_faqs_creator_idx
  on public.creator_audience_faqs (creator_id, ask_count desc);

drop trigger if exists creator_audience_faqs_set_updated_at
  on public.creator_audience_faqs;
create trigger creator_audience_faqs_set_updated_at
before update on public.creator_audience_faqs
for each row
execute function public.set_corpus_updated_at();


-- ─── 7. Retrieval RPC with topic + authorship filters ────────────────────
-- Supersedes match_creator_brain_chunks (210) for agent use. The older function
-- is left in place so nothing that already calls it breaks.
--
-- creator_id remains a REQUIRED argument. Cross-creator retrieval has no code
-- path here.

create or replace function public.match_creator_knowledge(
  query_embedding vector(1536),
  filter_creator_id uuid,
  match_count int default 12,
  filter_source_types text[] default array['tiktok_video']::text[],
  filter_topics text[] default null,
  creator_authored_only boolean default true,
  min_similarity float default 0.0
)
returns table (
  chunk_id uuid,
  source_id uuid,
  content_item_id uuid,
  chunk_text text,
  chunk_type text,
  topic text,
  source_type text,
  external_video_id text,
  source_url text,
  published_at timestamptz,
  engagement int,
  is_creator_authored boolean,
  creator_id uuid,
  similarity float
)
language sql
stable
as $$
  select
    c.id as chunk_id,
    c.source_id,
    s.content_item_id,
    c.chunk_text,
    c.chunk_type,
    c.topic,
    s.source_type,
    s.platform_video_id as external_video_id,
    s.original_url as source_url,
    coalesce(c.posted_at, s.published_at) as published_at,
    c.engagement,
    c.is_creator_authored,
    s.creator_id,
    (1 - (e.embedding <=> query_embedding))::float as similarity
  from public.content_chunks c
  join public.content_embeddings e on e.chunk_id = c.id
  join public.content_sources s on s.id = c.source_id
  where s.creator_id = filter_creator_id
    and c.approval_status <> 'rejected'
    and (
      filter_source_types is null
      or array_length(filter_source_types, 1) is null
      or s.source_type = any (filter_source_types)
    )
    and (
      filter_topics is null
      or array_length(filter_topics, 1) is null
      or c.topic = any (filter_topics)
    )
    and (not creator_authored_only or c.is_creator_authored)
    and (1 - (e.embedding <=> query_embedding)) >= min_similarity
  order by e.embedding <=> query_embedding
  limit greatest(1, least(match_count, 100));
$$;

grant execute on function public.match_creator_knowledge(
  vector(1536), uuid, int, text[], text[], boolean, float
) to service_role;

comment on function public.match_creator_knowledge is
  'Creator-scoped retrieval with topic + authorship filters. creator_id is REQUIRED. creator_authored_only defaults true so audience comments never leak into philosophy answers.';


-- ─── RLS ─────────────────────────────────────────────────────────────────
alter table if exists public.creator_brain_profiles enable row level security;
alter table if exists public.creator_tone_examples enable row level security;
alter table if exists public.creator_audience_faqs enable row level security;
