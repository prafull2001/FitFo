from __future__ import annotations

"""
Creator-scoped semantic retrieval for Creator Brain.

Wraps the ``match_creator_brain_chunks`` RPC (sql/210_creator_brain_ingestion.sql),
a sibling of ``match_content_chunks`` whose ``creator_id`` argument is REQUIRED
rather than nullable. Cross-creator retrieval is not something a caller can
forget to prevent — the SQL has no code path that returns another creator's
rows.

Each brain section has its own set of natural-language probes. Running several
short, specific queries per section and merging the hits pulls in far more
relevant evidence than one broad query, and it means a 300-video corpus can
back a section without any of it entering the prompt verbatim.
"""

import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Optional

from app.services import embeddings
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

SOURCE_TYPE_VIDEO = "tiktok_video"
SOURCE_TYPE_COMMENT = "tiktok_comment"

# Below this a chunk is noise; keep it low-ish because fitness phrasing varies.
DEFAULT_MIN_SIMILARITY = 0.18
DEFAULT_TOP_K = 14
# No single video may dominate a section's evidence.
DEFAULT_MAX_PER_VIDEO = 3


class CreatorBrainRetrievalError(RuntimeError):
    pass


@dataclass(frozen=True)
class BrainChunk:
    chunk_id: str
    source_id: str
    content_item_id: Optional[str]
    text: str
    chunk_type: Optional[str]
    source_type: str
    external_video_id: Optional[str]
    source_url: Optional[str]
    similarity: float
    topic: Optional[str] = None
    engagement: Optional[int] = None
    is_creator_authored: bool = True


# Probes per section. Deliberately phrased the way a creator talks on camera,
# not the way a textbook would — these are embedded and matched against speech.
SECTION_QUERIES: dict[str, list[str]] = {
    "programming_philosophy": [
        "how I structure a training split and weekly schedule",
        "how many sets and reps per muscle group per week",
        "training frequency, volume, and intensity beliefs",
        "full body versus push pull legs versus bro split",
        "how long should a workout be and how many days per week",
    ],
    "exercise_preferences": [
        "my favorite exercises and why I program them",
        "exercises I think are overrated or a waste of time",
        "form cues and how to set up for a lift",
        "machines versus free weights versus cables",
        "best exercise for chest back shoulders legs arms",
    ],
    "progression_rules": [
        "how to progress and add weight over time",
        "progressive overload, double progression, rep ranges",
        "when to increase load and when to deload",
        "how close to failure should you train, RIR and RPE",
        "how to break through a plateau",
    ],
    "nutrition_philosophy": [
        "how I approach calories and macros",
        "protein intake and how much you need",
        "bulking cutting and maintenance approach",
        "flexible dieting, food choices, meal timing",
        "supplements I recommend or think are useless",
    ],
    "communication_tone": [
        "how I talk to my audience, catchphrases and slang",
        "the way I open and close a video",
        "motivational and encouraging phrasing I use",
        "jokes, sarcasm, and humor in my delivery",
        "how blunt or direct I am when calling something out",
        "my personal story and what I share about myself",
    ],
    "injury_modifications": [
        "training around pain and injury",
        "what to do if your knees shoulders or lower back hurt",
        "exercise substitutions when something hurts",
        "when to see a physio or stop training",
        "warm up, mobility, and prehab advice",
    ],
    "beginner_vs_advanced": [
        "advice specifically for beginners just starting out",
        "what advanced lifters should do differently",
        "common beginner mistakes",
        "when you stop being a beginner, newbie gains",
        "how training changes as you get more experienced",
    ],
    "never_recommends": [
        "things I would never recommend or program",
        "myths and bad advice I want to debunk",
        "what not to do in the gym",
        "dangerous or pointless exercises and practices",
        "supplements, diets, or programs I warn against",
    ],
}

# Audience-side probes. These search the COMMENT corpus only and never feed
# creator-philosophy sections.
AUDIENCE_QUERIES: list[str] = [
    "questions people ask me",
    "what my audience struggles with",
    "requests for specific content or programs",
    "confusion and misconceptions in the comments",
    "objections and disagreement from viewers",
]


def _rows_to_chunks(rows: list[dict[str, Any]]) -> list[BrainChunk]:
    out: list[BrainChunk] = []
    for row in rows:
        text = str(row.get("chunk_text") or "").strip()
        if not text:
            continue
        out.append(
            BrainChunk(
                chunk_id=str(row.get("chunk_id") or ""),
                source_id=str(row.get("source_id") or ""),
                content_item_id=(
                    str(row["content_item_id"]) if row.get("content_item_id") else None
                ),
                text=text,
                chunk_type=(str(row["chunk_type"]) if row.get("chunk_type") else None),
                source_type=str(row.get("source_type") or SOURCE_TYPE_VIDEO),
                external_video_id=(
                    str(row["external_video_id"]) if row.get("external_video_id") else None
                ),
                source_url=(str(row["source_url"]) if row.get("source_url") else None),
                similarity=float(row.get("similarity") or 0.0),
                topic=(str(row["topic"]) if row.get("topic") else None),
                engagement=(
                    int(row["engagement"]) if row.get("engagement") is not None else None
                ),
                is_creator_authored=bool(row.get("is_creator_authored", True)),
            )
        )
    return out


async def search(
    query: str,
    *,
    creator_id: str,
    top_k: int = DEFAULT_TOP_K,
    source_types: Optional[list[str]] = None,
    topics: Optional[list[str]] = None,
    creator_authored_only: bool = True,
    min_similarity: float = DEFAULT_MIN_SIMILARITY,
) -> list[BrainChunk]:
    """One creator-scoped semantic search.

    ``creator_authored_only`` defaults True: audience comments must never be
    returned as evidence of what the creator believes. Audience-facing callers
    pass False explicitly.
    """
    cleaned = (query or "").strip()
    if not cleaned:
        raise CreatorBrainRetrievalError("empty_query")
    if not str(creator_id or "").strip():
        # Belt and braces: the RPC would reject a null, but failing here gives
        # a clearer error than a Postgres type complaint.
        raise CreatorBrainRetrievalError("creator_id_required")

    embedding = await embeddings.embed_text(cleaned)
    payload = {
        "query_embedding": embedding.vector,
        "filter_creator_id": creator_id,
        "match_count": max(1, min(int(top_k), 100)),
        "filter_source_types": source_types or [SOURCE_TYPE_VIDEO],
        "filter_topics": topics or None,
        "creator_authored_only": bool(creator_authored_only),
        "min_similarity": float(min_similarity),
    }

    def _call_rpc() -> list[dict[str, Any]]:
        supa = get_supabase()
        result = supa.rpc("match_creator_knowledge", payload).execute()
        return list(result.data or [])

    try:
        rows = await asyncio.to_thread(_call_rpc)
    except Exception as exc:  # noqa: BLE001
        raise CreatorBrainRetrievalError(
            f"match_creator_knowledge RPC failed: {exc}"
        ) from exc
    return _rows_to_chunks(rows)


def _dedupe_and_cap(
    chunks: list[BrainChunk],
    *,
    max_per_video: int,
    limit: int,
) -> list[BrainChunk]:
    """Highest-similarity-first, one copy per chunk, capped per source video.

    The per-video cap matters: without it a single long rant can supply every
    piece of "evidence" for a section and the resulting rules describe one
    video rather than the creator.
    """
    ordered = sorted(chunks, key=lambda c: c.similarity, reverse=True)
    seen_chunks: set[str] = set()
    per_video: dict[str, int] = {}
    out: list[BrainChunk] = []
    for chunk in ordered:
        if chunk.chunk_id in seen_chunks:
            continue
        video_key = chunk.external_video_id or chunk.source_id
        if per_video.get(video_key, 0) >= max_per_video:
            continue
        seen_chunks.add(chunk.chunk_id)
        per_video[video_key] = per_video.get(video_key, 0) + 1
        out.append(chunk)
        if len(out) >= limit:
            break
    return out


async def retrieve_for_section(
    section_key: str,
    *,
    creator_id: str,
    limit: int = 24,
    max_per_video: int = DEFAULT_MAX_PER_VIDEO,
    extra_queries: Optional[list[str]] = None,
) -> list[BrainChunk]:
    """Evidence for one brain section: several probes, merged and capped."""
    queries = list(SECTION_QUERIES.get(section_key) or [])
    if extra_queries:
        queries.extend(extra_queries)
    if not queries:
        queries = [section_key.replace("_", " ")]

    results = await asyncio.gather(
        *[
            search(
                query,
                creator_id=creator_id,
                top_k=DEFAULT_TOP_K,
                source_types=[SOURCE_TYPE_VIDEO],
            )
            for query in queries
        ],
        return_exceptions=True,
    )

    merged: list[BrainChunk] = []
    for result in results:
        if isinstance(result, BaseException):
            _log.warning("creator brain section probe failed (%s): %s", section_key, result)
            continue
        merged.extend(result)

    return _dedupe_and_cap(merged, max_per_video=max_per_video, limit=limit)


async def retrieve_audience_signal(
    *,
    creator_id: str,
    limit: int = 40,
    max_per_video: int = 5,
) -> list[BrainChunk]:
    """Audience questions/objections from the COMMENT corpus only."""
    results = await asyncio.gather(
        *[
            search(
                query,
                creator_id=creator_id,
                top_k=DEFAULT_TOP_K,
                source_types=[SOURCE_TYPE_COMMENT],
                # Audience material by definition — opt out of the
                # creator-authored default rather than returning nothing.
                creator_authored_only=False,
            )
            for query in AUDIENCE_QUERIES
        ],
        return_exceptions=True,
    )
    merged: list[BrainChunk] = []
    for result in results:
        if isinstance(result, BaseException):
            _log.warning("creator brain audience probe failed: %s", result)
            continue
        merged.extend(result)
    return _dedupe_and_cap(merged, max_per_video=max_per_video, limit=limit)


def record_section_sources(
    *,
    creator_id: str,
    coach_id: Optional[str],
    section_key: str,
    chunks: list[BrainChunk],
) -> None:
    """Persist which chunks backed a section so rules stay traceable."""
    if not chunks:
        return
    rows = [
        {
            "creator_id": creator_id,
            "coach_id": coach_id,
            "section_key": section_key,
            "chunk_id": chunk.chunk_id,
            "source_id": chunk.source_id or None,
            "similarity": chunk.similarity,
        }
        for chunk in chunks
        if chunk.chunk_id
    ]
    if not rows:
        return
    try:
        supa = get_supabase()
        supa.table("creator_brain_section_sources").upsert(
            rows, on_conflict="creator_id,section_key,chunk_id"
        ).execute()
    except Exception as exc:  # noqa: BLE001 — provenance is nice-to-have
        _log.warning("failed to record brain section sources (%s): %s", section_key, exc)
