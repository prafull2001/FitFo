# Creator Brain ingestion

How a creator's TikTok catalogue becomes a Creator Brain, and why each guarantee
holds.

## Flow

```
POST /creators/{id}/brain/import
        │  validate access → claim job row → queue Celery task → 202 (≈50ms)
        ▼
Celery: run_creator_brain_import
        │
        ├─ scrape      apify_tiktok_profile → upsert content_items (dedupe here)
        ├─ transcribe  transcribe_only → FULL transcript into content_sources
        ├─ index       chunking → embeddings → content_chunks/content_embeddings
        └─ generate    per-section retrieval → LLM → coaching_creator_brain.sections
```

The HTTP request never stays open. A first backfill of 300 videos runs for hours
in the worker; the browser can close, the API can redeploy, and the job carries
on. The dashboard polls `GET /creators/{id}/brain/import/{job_id}`.

## Why nothing is processed twice

Three independent layers, outermost first:

**1. One active job per creator.** A partial unique index —
`creator_import_jobs_one_active_idx` on `(creator_id, platform, job_type)` where
status is non-terminal — makes a second concurrent import impossible in the
database. `claim_import_job` pre-checks for a running job, and if it loses a
race it catches the 23505 and returns the winner. The caller gets
`created: false` and the existing job.

**2. One row per video.** `content_items` has
`unique (creator_id, platform, external_id)`. Creator-scoped on purpose: two
creators may legitimately reference the same TikTok video id, and a global key
would silently merge them. `upsert_video` catches the unique violation and
re-reads rather than failing.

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
| `CREATOR_BRAIN_POINT_LIMIT` | 20 | Rules kept per section |
| `CREATOR_BRAIN_EVIDENCE_LIMIT` | 10 | Verbatim quotes kept per section |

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
