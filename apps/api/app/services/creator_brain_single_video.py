from __future__ import annotations

"""
Single-video pipeline run — the debug path.

Runs exactly one video through every stage the daily backfill uses, and returns
a per-stage report instead of just a status. The point is to make a broken
pipeline obvious on one video before 300 of them fail silently:

    url → metadata → transcript → comments → chunks → topics → embeddings
        → retrieval check → agent answer

Nothing here is a parallel implementation. Every stage calls the same function
the batch path calls, so "it worked on one video" is real evidence about the
batch. The only difference is that this returns diagnostics and never swallows
an error.

Each stage reports ``ok``, a short ``detail``, timing, and (where meaningful) a
sample of what it produced, so you can eyeball transcript accuracy and answer
quality rather than trusting a green checkmark.
"""

import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import (
    apify_tiktok_comments,
    chunking,
    corpus_db,
    creator_brain_jobs_db as jobs_db,
    creator_brain_topics,
    embeddings,
    transcribe_only,
)

_log = logging.getLogger(__name__)

PLATFORM_TIKTOK = "tiktok"
PLATFORM_INSTAGRAM = "instagram"
SOURCE_TYPE_VIDEO = "tiktok_video"
SOURCE_TYPE_COMMENT = "tiktok_comment"

# What a healthy transcript looks like. Below this and something is wrong with
# audio extraction, not with the creator.
MIN_HEALTHY_TRANSCRIPT_CHARS = 120


@dataclass
class StageResult:
    name: str
    ok: bool
    detail: str = ""
    duration_ms: int = 0
    data: Dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> Dict[str, Any]:
        return {
            "stage": self.name,
            "ok": self.ok,
            "detail": self.detail,
            "duration_ms": self.duration_ms,
            **({"data": self.data} if self.data else {}),
        }


class _Timer:
    def __init__(self) -> None:
        self.start = time.monotonic()

    def ms(self) -> int:
        return int((time.monotonic() - self.start) * 1000)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _platform_from_url(url: str) -> str:
    return PLATFORM_INSTAGRAM if "instagram.com" in (url or "").lower() else PLATFORM_TIKTOK


def _video_id_from_url(url: str, platform: str) -> Optional[str]:
    """Pull the platform video id out of a URL.

    Only used for the single-video path; the batch path gets ids straight from
    the scraper, which is more reliable than URL parsing.
    """
    import re

    clean = (url or "").split("?")[0].rstrip("/")
    if platform == PLATFORM_INSTAGRAM:
        match = re.search(r"/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)", clean)
        return match.group(1) if match else None
    match = re.search(r"/video/(\d+)", clean)
    if match:
        return match.group(1)
    # Short links (vm.tiktok.com/XXXX) have no embedded numeric id.
    match = re.search(r"tiktok\.com/([A-Za-z0-9]+)$", clean)
    return match.group(1) if match else None


async def run_single_video(
    *,
    creator_id: str,
    video_url: str,
    coach_id: Optional[str] = None,
    include_comments: bool = True,
    test_question: Optional[str] = None,
) -> Dict[str, Any]:
    """Run one video end to end and report every stage.

    Idempotent: re-running the same URL reuses the existing video row and
    replaces its chunks rather than duplicating anything.
    """
    stages: List[StageResult] = []
    url = (video_url or "").strip()
    platform = _platform_from_url(url)

    # ── stage 1: identify ────────────────────────────────────────────────
    timer = _Timer()
    external_id = _video_id_from_url(url, platform)
    if not url.startswith("http"):
        stages.append(StageResult("identify", False, "not_a_url", timer.ms()))
        return _report(creator_id, url, stages)
    if not external_id:
        stages.append(
            StageResult(
                "identify",
                False,
                "could_not_extract_platform_video_id_from_url",
                timer.ms(),
            )
        )
        return _report(creator_id, url, stages)
    stages.append(
        StageResult(
            "identify",
            True,
            f"{platform} video {external_id}",
            timer.ms(),
            {"platform": platform, "external_video_id": external_id},
        )
    )

    # ── stage 2: video record (dedupe) ───────────────────────────────────
    timer = _Timer()
    try:
        item, created = jobs_db.upsert_video(
            creator_id=creator_id,
            platform=platform,
            external_id=external_id,
            fields={
                "url": url,
                "canonical_url": jobs_db.normalize_video_url(url) or None,
                "scraped_at": _now_iso(),
            },
        )
    except Exception as exc:  # noqa: BLE001
        stages.append(StageResult("video_record", False, f"upsert_failed: {exc}", timer.ms()))
        return _report(creator_id, url, stages)
    item_id = str(item["id"])
    stages.append(
        StageResult(
            "video_record",
            True,
            "inserted" if created else "already existed (deduped)",
            timer.ms(),
            {"content_item_id": item_id, "created": created},
        )
    )

    # ── stage 3: transcript ──────────────────────────────────────────────
    timer = _Timer()
    try:
        if platform == PLATFORM_INSTAGRAM:
            result = await transcribe_only.transcribe_instagram_url(url)
        else:
            result = await transcribe_only.transcribe_tiktok_url(url)
    except Exception as exc:  # noqa: BLE001
        jobs_db.set_video_stage(
            item_id, transcript_status="failed", transcript_error=str(exc)[:500]
        )
        stages.append(StageResult("transcript", False, f"failed: {exc}", timer.ms()))
        return _report(creator_id, url, stages)

    transcript = (result.text or "").strip()
    if not transcript:
        jobs_db.set_video_stage(
            item_id,
            transcript_status="unavailable",
            transcript_error=f"empty ({result.audio_state})",
        )
        stages.append(
            StageResult(
                "transcript",
                False,
                f"empty transcript (audio_state={result.audio_state})",
                timer.ms(),
            )
        )
        return _report(creator_id, url, stages)

    # Surface a short transcript rather than treating it as success — it's the
    # usual symptom of audio extraction half-working.
    healthy = len(transcript) >= MIN_HEALTHY_TRANSCRIPT_CHARS
    stages.append(
        StageResult(
            "transcript",
            True,
            (
                f"{len(transcript)} chars via {result.model}"
                if healthy
                else f"only {len(transcript)} chars — check audio extraction"
            ),
            timer.ms(),
            {
                "chars": len(transcript),
                "model": result.model,
                "language": result.language,
                "audio_state": result.audio_state,
                "looks_healthy": healthy,
                # Eyeball this to judge accuracy.
                "sample": transcript[:600],
            },
        )
    )

    # ── stage 4: corpus source ───────────────────────────────────────────
    timer = _Timer()
    try:
        source = corpus_db.upsert_content_source(
            creator_id=creator_id,
            platform=platform,
            platform_video_id=external_id,
            original_url=url,
            caption=item.get("caption"),
            source_type=SOURCE_TYPE_VIDEO,
            published_at=item.get("posted_at"),
            content_item_id=item_id,
        )
        source_id = str(source["id"])
        corpus_db.update_content_source(
            source_id,
            transcript=transcript,
            transcript_model=result.model,
            transcript_language=result.language,
            processed_status="transcribed",
        )
        jobs_db.set_video_stage(
            item_id, transcript_status="completed", corpus_source_id=source_id
        )
    except Exception as exc:  # noqa: BLE001
        stages.append(StageResult("store_transcript", False, f"failed: {exc}", timer.ms()))
        return _report(creator_id, url, stages)
    stages.append(
        StageResult(
            "store_transcript",
            True,
            "full transcript stored (not clipped)",
            timer.ms(),
            {"content_source_id": source_id},
        )
    )

    # ── stage 5: comments ────────────────────────────────────────────────
    if include_comments and platform == PLATFORM_TIKTOK:
        timer = _Timer()
        try:
            raw_comments = await apify_tiktok_comments.fetch_comments(
                [url], comments_per_post=30
            )
            usable = [
                c
                for c in (apify_tiktok_comments.normalize_comment(r) for r in raw_comments)
                if (c.get("text") or "").strip()
            ]
            jobs_db.set_comments_scraped(item_id, len(usable))
            stages.append(
                StageResult(
                    "comments",
                    True,
                    f"{len(usable)} comments captured",
                    timer.ms(),
                    {
                        "count": len(usable),
                        "sample": [c["text"][:120] for c in usable[:5]],
                    },
                )
            )
        except Exception as exc:  # noqa: BLE001 — comments are not load-bearing
            stages.append(
                StageResult("comments", False, f"failed (non-fatal): {exc}", timer.ms())
            )
    else:
        stages.append(
            StageResult("comments", True, "skipped", 0, {"skipped": True})
        )

    # ── stage 6: chunk ───────────────────────────────────────────────────
    timer = _Timer()
    try:
        candidates = await chunking.chunk_transcript(
            transcript, caption=str(item.get("caption") or "")
        )
    except Exception as exc:  # noqa: BLE001
        jobs_db.set_video_stage(item_id, corpus_status="failed", corpus_error=str(exc)[:500])
        stages.append(StageResult("chunk", False, f"failed: {exc}", timer.ms()))
        return _report(creator_id, url, stages)
    if not candidates:
        jobs_db.set_video_stage(item_id, corpus_status="skipped")
        stages.append(
            StageResult(
                "chunk",
                False,
                "chunker returned nothing — transcript may be all filler/sponsorship",
                timer.ms(),
            )
        )
        return _report(creator_id, url, stages)
    stages.append(
        StageResult(
            "chunk",
            True,
            f"{len(candidates)} chunks",
            timer.ms(),
            {
                "count": len(candidates),
                "sample": [
                    {"chunk_type": c.chunk_type, "text": c.text[:160]}
                    for c in candidates[:3]
                ],
            },
        )
    )

    # ── stage 7: topics ──────────────────────────────────────────────────
    timer = _Timer()
    rows = [
        {"chunk_index": i, "chunk_text": c.text, "chunk_type": c.chunk_type}
        for i, c in enumerate(candidates)
    ]
    topics = await creator_brain_topics.classify_chunks(rows)
    stages.append(
        StageResult(
            "topics",
            True,
            ", ".join(sorted(set(topics))) or "none",
            timer.ms(),
            {"topics": topics},
        )
    )

    # ── stage 8: embed ───────────────────────────────────────────────────
    timer = _Timer()
    try:
        # Replace so a re-run doesn't stack duplicate chunks.
        if corpus_db.list_chunks_for_source(source_id):
            corpus_db.delete_chunks_for_source(source_id)

        engagement = item.get("view_count") or item.get("like_count")
        payload = [
            {
                **row,
                "approval_status": "approved",
                "topic": topics[i] if i < len(topics) else None,
                "posted_at": item.get("posted_at"),
                "engagement": int(engagement) if engagement else None,
                "is_creator_authored": True,
            }
            for i, row in enumerate(rows)
        ]
        inserted = corpus_db.insert_chunks(source_id, payload)
        vectors = await embeddings.embed_texts([r["chunk_text"] for r in payload])
        for chunk_row, vector in zip(inserted, vectors):
            corpus_db.upsert_embedding(
                chunk_id=str(chunk_row["id"]),
                embedding=vector.vector,
                model=vector.model,
            )
        corpus_db.update_content_source(source_id, processed_status="embedded")
        jobs_db.set_video_stage(item_id, corpus_status="completed")
        jobs_db.touch_embedded_at(item_id)
    except Exception as exc:  # noqa: BLE001
        jobs_db.set_video_stage(item_id, corpus_status="failed", corpus_error=str(exc)[:500])
        stages.append(StageResult("embed", False, f"failed: {exc}", timer.ms()))
        return _report(creator_id, url, stages)
    stages.append(
        StageResult(
            "embed",
            True,
            f"{len(payload)} chunks embedded",
            timer.ms(),
            {"chunks": len(payload), "model": vectors[0].model if vectors else None},
        )
    )

    # ── stage 9: retrieval check ─────────────────────────────────────────
    # Proves the chunks are actually findable — an embed that "succeeded" but
    # can't be retrieved is the failure mode this catches.
    timer = _Timer()
    probe = (candidates[0].text or "")[:200]
    try:
        from app.services import creator_brain_retrieval as retrieval

        hits = await retrieval.search(probe, creator_id=creator_id, top_k=5)
        found = any(h.source_id == source_id for h in hits)
        stages.append(
            StageResult(
                "retrieval",
                found,
                (
                    f"round-trip ok ({len(hits)} hits, top sim "
                    f"{hits[0].similarity:.3f})"
                    if found and hits
                    else "chunks embedded but NOT retrievable for this creator"
                ),
                timer.ms(),
                {
                    "hits": len(hits),
                    "top_similarity": hits[0].similarity if hits else None,
                },
            )
        )
    except Exception as exc:  # noqa: BLE001
        stages.append(StageResult("retrieval", False, f"failed: {exc}", timer.ms()))

    # ── stage 10: agent answer ───────────────────────────────────────────
    # The real acceptance test: does an answer grounded in this one video come
    # back sounding like the creator?
    timer = _Timer()
    question = (test_question or "").strip() or _question_from_chunk(candidates[0].text)
    try:
        from app.services import creator_brain_agent

        answer = await creator_brain_agent.answer(
            creator_id=creator_id,
            question=question,
            coach_id=coach_id,
        )
        stages.append(
            StageResult(
                "agent_answer",
                bool(answer.get("answer")),
                answer.get("verification", {}).get("detail", "answered"),
                timer.ms(),
                {
                    "question": question,
                    "answer": answer.get("answer"),
                    "grounded": answer.get("verification", {}).get("grounded"),
                    "evidence_used": answer.get("evidence_count"),
                },
            )
        )
    except Exception as exc:  # noqa: BLE001
        stages.append(StageResult("agent_answer", False, f"failed: {exc}", timer.ms()))

    return _report(creator_id, url, stages)


def _question_from_chunk(text: str) -> str:
    """A plausible user question for the debug answer, derived from the video."""
    snippet = " ".join((text or "").split())[:120]
    return f"What do you think about this: {snippet}?" if snippet else "What's your training philosophy?"


def _report(creator_id: str, url: str, stages: List[StageResult]) -> Dict[str, Any]:
    failed = [s.name for s in stages if not s.ok]
    return {
        "creator_id": creator_id,
        "video_url": url,
        "ok": not failed,
        "failed_stages": failed,
        # The first failure is the one worth fixing; later stages are usually
        # collateral.
        "first_failure": failed[0] if failed else None,
        "stages": [s.as_dict() for s in stages],
        "total_ms": sum(s.duration_ms for s in stages),
    }
