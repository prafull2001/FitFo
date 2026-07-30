# Creator Brain ingestion

How a creator's TikTok catalogue becomes a Creator Brain, and why each guarantee
holds.

## Start here: prove the pipeline on one video

Before scaling to hundreds of videos, run one through every stage and read the
report:

```
POST /creators/{id}/brain/debug-video
     {"video_url": "https://tiktok.com/@jacob/video/7412…", "test_question": "how many sets?"}
```

Synchronous (30–90s), and returns a per-stage result — `ok`, `detail`, timing,
and a sample of what the stage produced:

```
identify → video_record → transcript → store_transcript → comments
         → chunk → topics → embed → retrieval → agent_answer
```

Read `first_failure` first; later stages are usually collateral. Things this
catches that a status code wouldn't:

- **transcript** reports `looks_healthy: false` on a suspiciously short
  transcript — the usual symptom of audio extraction half-working — plus a
  600-char sample so you can judge accuracy yourself
- **retrieval** does a round trip: it searches for the chunk it just embedded and
  fails if it isn't findable. An embed that "succeeded" but can't be retrieved is
  otherwise silent
- **agent_answer** returns the actual answer text and whether it was grounded, so
  you can judge whether it sounds like the creator

Every stage calls the same function the batch path calls, so "it worked on one
video" is real evidence about the batch, not a parallel implementation.

## Flow

```
POST /creators/{id}/brain/import
        │  validate access → claim job row → queue Celery task → 202 (≈50ms)
        ▼
Celery: run_creator_brain_import
        │
        ├─ scrape      apify_tiktok_profile → upsert content_items (dedupe here)
        ├─ transcribe  transcribe_only → FULL transcript into content_sources
        ├─ index       chunking → topics → embeddings → content_chunks
        ├─ generate    per-section retrieval → LLM → coaching_creator_brain.sections
        └─ profile     philosophy + tone passes → creator_brain_profiles
```

The HTTP request never stays open. A first backfill of 300 videos runs for hours
in the worker; the browser can close, the API can redeploy, and the job carries
on. The dashboard polls `GET /creators/{id}/brain/import/{job_id}`.

## Daily backfill: 100 videos, checkpoint that can't skip

`run_creator_brain_daily_cron` runs at 09:00 UTC (Celery beat) and processes up
to `CREATOR_BRAIN_DAILY_VIDEO_CAP` (100) *new* videos per creator per day.

The order is strict, and it is the whole point:

```
load checkpoint → fetch page → process each video, marking each individually
    → ONLY IF the batch completed, save the new checkpoint
```

If the scrape fails, or the batch dies mid-way, the checkpoint is **left
untouched** and tomorrow re-reads the same window. Re-reading costs nothing
because dedupe and stage-skipping absorb it. The dangerous inverse — advancing
the cursor past a batch where video 60 failed, orphaning 60–100 forever — cannot
happen because nothing writes the checkpoint on the failure path.

Batches walk **newest-first** so recent content is ingested before history.
`last_processed_video_id` / `last_processed_posted_at` store the **oldest**
video successfully claimed in the last completed batch — how far back the
walk has reached. Already-ingested IDs are skipped on every run, so worker
restarts and re-reads never reprocess successes. Apify's profile actor isn't
cursor-based; the post-date watermark is the documented fallback when the
scraper gives no pagination cursor.

Quota resets on date rollover (`daily_quota_date`), not via a separate job, so a
missed day grants one day's allowance rather than two.

`backfill_complete` is set only after `CREATOR_BRAIN_EMPTY_RUNS_TO_FINISH` (2)
*consecutive* runs find nothing new — a single empty page can be a scraper
hiccup rather than the end of a catalogue.

Failed videos get exponential backoff (`next_retry_at`, 30m → 60m → 120m) and are
picked up independently of the cursor. After 4 attempts a video is **parked**
rather than retried nightly forever.

## Why nothing is processed twice

Three independent layers, outermost first:

**1. One active job per creator.** A partial unique index —
`creator_import_jobs_one_active_idx` on `(creator_id, platform, job_type)` where
status is non-terminal — makes a second concurrent import impossible in the
database. `claim_import_job` pre-checks for a running job, and if it loses a
race it catches the 23505 and returns the winner. The caller gets
`created: false` and the existing job.

**2. One row per video.** Identity is checked in order, each enforced in
Postgres (creator-scoped):

1. `unique (creator_id, platform, external_id)` — platform video id
2. `unique (creator_id, platform, canonical_url)` where URL present — normalized
   page URL (query/fragment stripped, `m.`/`www.` collapsed)
3. `unique (creator_id, platform, media_hash)` where hash present — optional
   scrape media fingerprint (cover path + duration)

`upsert_video` looks up in that order, normalizes URLs before write, catches
any unique violation, and re-reads rather than failing. Duplicate skips are
logged per video and counted on the job as `videos_skipped` /
`stats.duplicates`.

**3. One pass per stage.** `transcript_status` and `corpus_status` are separate
columns. `videos_needing_stage` only ever returns rows in `pending` or `failed`,
so a completed video is *invisible* to the next pass. This is what makes a Celery
retry cheap: it resumes at the failure instead of restarting the creator.

Re-scraping a known video refreshes only metadata — views, likes, caption,
`last_seen_at`. `upsert_video` strips stage columns from the update payload, so
even a caller that passes `transcript_status` cannot undo completed work.

## Content hash

`content_hash` is SHA-256 over normalized
`(creator_id, platform, external_id, caption, published_at, duration)`.

It is a **secondary** signal. `external_id` is the identity; the hash detects a
caption edit or a malformed scraper payload, which means the corpus copy is
stale even though the video is not new. Transcript text is deliberately not part
of it — transcription is non-deterministic, so it would produce false diffs.

## Incremental scraping

First import → backfill (`CREATOR_BRAIN_BACKFILL_LIMIT`, default 300).
Later imports → recent window (`CREATOR_BRAIN_INCREMENTAL_LIMIT`, default 60).

Pagination stops after `CREATOR_BRAIN_KNOWN_STREAK_STOP` (default 20)
*consecutive* already-known video ids. Not after the first one: TikTok pins
videos to the top of a profile and Apify ordering is not strictly chronological,
so the first few results are routinely known even when new videos exist below.

The rule of thumb the design follows:

> Scraper optimization reduces duplicate fetching.
> Database uniqueness guarantees duplicate prevention.

The early stop is only ever an optimization. Correctness never depends on it.

## Retrieval-based generation

The old path clipped transcripts to 4,000 chars and stuffed every one into a
single prompt — which capped the corpus at roughly ten videos.

Now each of the eight sections runs 5–6 section-specific semantic searches
(`SECTION_QUERIES` in `creator_brain_retrieval.py`), merges the hits, drops
duplicates, and caps how many chunks any single video may contribute
(`DEFAULT_MAX_PER_VIDEO = 3`). Without that cap one long rant supplies all the
"evidence" for a section and the rules end up describing one video rather than
the creator.

Only the retrieved excerpts enter the prompt, so corpus size is unbounded.
`creator_brain_section_sources` records which chunks backed each section, and
`POST /creators/{id}/brain/regenerate` rebuilds everything from the corpus with
no scraping — useful after a prompt or model change.

## Knowledge vs tone: two passes, deliberately

Embeddings give the agent facts. They do not give it a philosophy or a voice, so
`creator_brain_profile` runs two separate passes over *different* evidence:

| | Knowledge | Tone |
|---|---|---|
| Question | What do they believe? | How do they talk? |
| Retrieval | filtered to belief-carrying topics (principles, progression, nutrition, opinions, mistakes, injury) | **unfiltered** — voice is in every chunk |
| Per-video cap | 3 chunks | 5 chunks (consecutive lines show rhythm) |
| Prompt sees | topic labels + source ids | plain excerpts, no metadata |
| Output | `core_beliefs`, `training_methodology`, `progression_system`, `disagrees_with` | `rules[]`, `common_phrases[]`, `directness`, `response_length`, `opens_with`, `how_they_disagree` |

Running these as one pass is what produces a "tone" section full of restated
training advice. The tone prompt is explicitly told to ignore subject matter, and
gets no topic metadata that could nudge it back toward content.

The `rules[]` field is the load-bearing one. Each rule must change how a sentence
gets written:

- good: *"Open with the blunt claim, then justify it with a number"*
- bad: *"Is motivational and helpful"*

### Tone examples beat more transcripts

More data does not fix tone; examples do. `creator_tone_examples` holds
(question, evidence, ideal answer) triples from two sources:

- **`creator_reply`** — mined from a real audience question plus the creator's own
  reply. Ground truth: they wrote the answer. Auto-approved, quality 0.9.
- **`synthesized`** — generated from retrieved evidence + the tone profile.
  Unapproved by default so a coach can vet them, quality 0.6.

The agent picks 3 few-shots, same-topic first, highest quality first.

## The agent answer flow

```
classify → retrieve knowledge → load philosophy → load tone examples
         → generate → verify grounding → return
```

Two things worth knowing:

**It refuses rather than invents.** Under `MIN_EVIDENCE_CHUNKS` (2) retrieved
chunks, `answer` is `None` with `reason: insufficient_creator_content`. An agent
speaking in a real person's name should say nothing rather than fill the gap with
generic advice.

**Verification is a separate pass.** Asking one call to both write and self-audit
reliably produces a confident "yes, supported", so the check runs afterward
against the retrieved evidence. Any claim it lists as unsupported flips
`grounded` to false *even if the model also said `grounded: true`*. A failed
audit returns `grounded: None` — unavailable, explicitly not a pass.

Topic classification that guesses wrong would otherwise starve retrieval, so a
too-narrow topic filter retries unfiltered before giving up.

## Comments stay separate

A top comment saying "you should do 20 sets a week" is a stranger's opinion.
Treating it as the creator's philosophy puts words in their mouth, so separation
is enforced in three places:

- their own table, `creator_audience_comments`
- `content_sources.source_type = 'tiktok_comment'` when embedded
- `match_creator_brain_chunks` defaults `filter_source_types` to
  `['tiktok_video']`, so a philosophy query must opt in to see them

The exception: a comment authored by the creator's own handle is flagged
`is_creator_reply` and indexed as `tiktok_video` — that IS first-party voice,
and often their bluntest phrasing.

Comments have their own job type (`brain_comments`), so they run independently
of a video import and neither blocks the other.

## Creator isolation

Every record carries `creator_id`. Every route calls `_require_creator_access`,
which returns 404 (not 403 — that would confirm the id exists) for a creator the
caller doesn't own.

`match_creator_brain_chunks` takes `filter_creator_id` as a **required**
argument, unlike `match_content_chunks` where it is nullable and easy to forget.
There is no code path in the RPC that returns another creator's rows.

## Failure handling

A single bad video never fails an import. Per-video errors are recorded on the
row (`transcript_error` / `corpus_error`) and counted on the job; the loop
continues.

Final status:
- `completed` — everything attempted succeeded
- `partially_completed` — some videos failed, import made progress
- `failed` — nothing usable came out

Celery retries with exponential backoff (30s → 900s, jittered, 4 attempts) cover
transient Apify/OpenAI/Supabase failures. On the last attempt the task closes the
job out, so a dead worker can't wedge the active-job index. `reap_stale_jobs`
(via `reap_stale_creator_brain_jobs`) is the backstop for a worker killed mid-run.

Permanent outcomes are not retried forever: a video with no URL or a silent
video is marked `unavailable`, not `failed`.

## Environment variables

| Var | Default | Effect |
|---|---|---|
| `CREATOR_BRAIN_BACKFILL_LIMIT` | 300 | Videos requested on a first import |
| `CREATOR_BRAIN_INCREMENTAL_LIMIT` | 60 | Videos requested on later imports |
| `CREATOR_BRAIN_KNOWN_STREAK_STOP` | 20 | Consecutive known videos before early stop |
| `CREATOR_BRAIN_TRANSCRIBE_CONCURRENCY` | 3 | Parallel transcriptions |
| `CREATOR_BRAIN_TRANSCRIBE_BATCH` | 200 | Videos transcribed per pass |
| `CREATOR_BRAIN_CORPUS_BATCH` | 200 | Videos chunked+embedded per pass |
| `CREATOR_BRAIN_TRANSCRIBE_TIMEOUT` | 180 | Per-video transcription timeout (s) |
| `CREATOR_BRAIN_POINT_LIMIT` | unlimited | Optional hard cap on rules per section (omit / 0 / unlimited = no cap) |
| Data scrape history | `coaching_creator_brain.data_scrape` | Durable per-coach URL history / cursor / daily / cron (migration 230) |
| `CREATOR_BRAIN_EVIDENCE_LIMIT` | 10 | Verbatim quotes kept per section |
| `CREATOR_BRAIN_DAILY_VIDEO_CAP` | 100 | New videos per creator per day |
| `CREATOR_BRAIN_PAGE_SIZE` | 200 | Videos requested per scrape page |
| `CREATOR_BRAIN_EMPTY_RUNS_TO_FINISH` | 2 | Consecutive empty runs before backfill_complete |

## API

| Route | Purpose |
|---|---|
| `POST /creators/{id}/brain/debug-video` | One video, all stages, per-stage report |
| `POST /creators/{id}/brain/import` | Queue a background import (202) |
| `GET /creators/{id}/brain/import/{job_id}` | Poll progress |
| `GET /creators/{id}/brain/import` | Active jobs + corpus counts |
| `POST /creators/{id}/brain/backfill/run` | Run today's batch now |
| `GET /creators/{id}/brain/backfill` | Checkpoint + remaining quota |
| `GET /creators/{id}/brain/profile` | Philosophy + voice model |
| `POST /creators/{id}/brain/profile/build` | Rebuild profile from corpus |
| `POST /creators/{id}/brain/ask` | Answer as the creator, with grounding report |
| `GET /creators/{id}/brain/faqs` | Recurring audience questions |
| `POST /creators/{id}/brain/regenerate` | Rebuild sections from corpus |

## Observability

Structured single-line logs, greppable by field:

```
creator_brain job_id=… creator_id=… external_video_id=… stage=… attempt=… status=… duration=… error=…
```

`GET /creators/{id}/brain/import/{job_id}` exposes `videos_discovered`,
`videos_skipped`, `videos_processed`, `videos_failed`, `progress_percent`,
`current_stage` and a free-form `stats` blob — enough for:

```
Discovering TikTok videos
84 videos found · 61 already imported · 20 processed · 3 failed
Building Creator Brain
```
