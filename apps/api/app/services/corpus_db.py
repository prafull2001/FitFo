from __future__ import annotations

"""
Supabase reads/writes for the creator-corpus tables.

This intentionally mirrors the style of `supabase_db.py` (function-per-call,
explicit kwargs, surface RuntimeErrors) so the corpus is debuggable with the
same patterns the rest of the API uses.
"""

import re
from typing import Any, Iterable, Optional

from app.services.supabase_db import get_supabase


# ─── creators ───────────────────────────────────────────────────────────


def upsert_creator(
    *,
    platform: str,
    handle: str,
    display_name: Optional[str] = None,
    notes: Optional[str] = None,
) -> dict[str, Any]:
    """Insert or fetch a creator row keyed by (platform, handle)."""
    supa = get_supabase()
    cleaned_handle = handle.lstrip("@").strip().lower()
    if not cleaned_handle:
        raise ValueError("Empty creator handle")

    existing = (
        supa.table("creators")
        .select("*")
        .eq("platform", platform)
        .eq("handle", cleaned_handle)
        .limit(1)
        .execute()
    )
    if existing.data:
        return existing.data[0]

    payload: dict[str, Any] = {
        "platform": platform,
        "handle": cleaned_handle,
    }
    if display_name is not None:
        payload["display_name"] = display_name
    if notes is not None:
        payload["notes"] = notes

    result = supa.table("creators").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (creators) returned no data")
    return result.data[0]


def get_creator_by_handle(platform: str, handle: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creators")
        .select("*")
        .eq("platform", platform)
        .eq("handle", handle.lstrip("@").strip().lower())
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def get_creator_by_id(creator_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creators")
        .select("*")
        .eq("id", creator_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def _parse_social_username(handle: str, *, platform: str) -> str:
    cleaned = (handle or "").strip()
    at_match = re.search(r"@([A-Za-z0-9._]+)", cleaned)
    if at_match:
        return at_match.group(1).lower()
    domain = "tiktok.com" if platform == "tiktok" else "instagram.com"
    if domain in cleaned:
        return cleaned.rstrip("/").split("/")[-1].lstrip("@").strip().lower()
    return cleaned.lstrip("@").strip().lower()


def set_creator_tiktok_handle(creator_id: str, handle: str) -> dict[str, Any]:
    """
    Persist the TikTok scrape handle on a creator's ``social_links.tiktok``.

    Accepts a bare handle or a full URL; stores the canonical profile URL so
    anything rendering the link still works, and `resolve_scrape_handle` can
    parse the username back out at ingest time.
    """
    username = _parse_social_username(handle, platform="tiktok")
    if not username:
        raise ValueError("Empty TikTok handle")

    supa = get_supabase()
    creator = get_creator_by_id(creator_id)
    if not creator:
        raise RuntimeError(f"creator {creator_id} not found")
    links = dict(creator.get("social_links") or {})
    links["tiktok"] = f"https://www.tiktok.com/@{username}"
    result = (
        supa.table("creators")
        .update({"social_links": links})
        .eq("id", creator_id)
        .execute()
    )
    if not result.data:
        raise RuntimeError(f"creator {creator_id} not found")
    return result.data[0]


def set_creator_instagram_handle(creator_id: str, handle: str) -> dict[str, Any]:
    """Persist the Instagram scrape handle on a creator's ``social_links.instagram``."""
    username = _parse_social_username(handle, platform="instagram")
    if not username:
        raise ValueError("Empty Instagram handle")

    supa = get_supabase()
    creator = get_creator_by_id(creator_id)
    if not creator:
        raise RuntimeError(f"creator {creator_id} not found")
    links = dict(creator.get("social_links") or {})
    links["instagram"] = f"https://www.instagram.com/{username}/"
    result = (
        supa.table("creators")
        .update({"social_links": links})
        .eq("id", creator_id)
        .execute()
    )
    if not result.data:
        raise RuntimeError(f"creator {creator_id} not found")
    return result.data[0]


def corpus_counts_by_creator(
    creator_ids: list[str],
) -> dict[str, dict[str, int]]:
    """
    Per-creator corpus depth for the admin picker: how many sources and chunks
    (total + approved) each creator has. content_chunks key off source_id, so we
    map sources→creator once and aggregate in Python (admin volume is small).
    """
    base = {"sources": 0, "chunks": 0, "approved_chunks": 0}
    counts: dict[str, dict[str, int]] = {cid: dict(base) for cid in creator_ids}
    if not creator_ids:
        return counts

    supa = get_supabase()
    sources = (
        supa.table("content_sources")
        .select("id, creator_id")
        .in_("creator_id", creator_ids)
        .execute()
        .data
        or []
    )
    source_to_creator: dict[str, str] = {}
    for row in sources:
        cid = row.get("creator_id")
        sid = row.get("id")
        if cid is None or sid is None:
            continue
        source_to_creator[str(sid)] = str(cid)
        counts.setdefault(str(cid), dict(base))["sources"] += 1

    source_ids = list(source_to_creator.keys())
    for start in range(0, len(source_ids), 200):
        batch = source_ids[start : start + 200]
        chunks = (
            supa.table("content_chunks")
            .select("source_id, approval_status")
            .in_("source_id", batch)
            .execute()
            .data
            or []
        )
        for chunk in chunks:
            cid = source_to_creator.get(str(chunk.get("source_id")))
            if not cid:
                continue
            bucket = counts.setdefault(cid, dict(base))
            bucket["chunks"] += 1
            if chunk.get("approval_status") == "approved":
                bucket["approved_chunks"] += 1
    return counts


def coaches_by_creator_ids(creator_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Batch lookup coaching_coaches rows keyed by creator_id."""
    cleaned = [str(cid).strip() for cid in creator_ids if str(cid).strip()]
    if not cleaned:
        return {}
    supa = get_supabase()
    result = (
        supa.table("coaching_coaches")
        .select("id, handle, name, creator_id")
        .in_("creator_id", cleaned)
        .execute()
    )
    out: dict[str, dict[str, Any]] = {}
    for row in result.data or []:
        cid = row.get("creator_id")
        if cid is not None:
            out[str(cid)] = row
    return out


def get_coach_for_creator(creator_id: str) -> Optional[dict[str, Any]]:
    """
    Return the `coaching_coaches` row linked to this creator, if any.

    The corpus must always hang off a real coach: ingest is blocked when this
    returns None so no creator row accumulates content without a coach behind it.
    """
    supa = get_supabase()
    result = (
        supa.table("coaching_coaches")
        .select("id, handle, name, creator_id")
        .eq("creator_id", creator_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


# ─── content_sources ────────────────────────────────────────────────────


def upsert_content_source(
    *,
    creator_id: str,
    platform: str,
    platform_video_id: str,
    original_url: str,
    caption: Optional[str] = None,
    apify_meta: Optional[dict[str, Any]] = None,
    source_type: str = "tiktok_video",
    published_at: Optional[str] = None,
    author_handle: Optional[str] = None,
    content_item_id: Optional[str] = None,
) -> dict[str, Any]:
    """
    Insert a source row, or fetch the existing one for
    (creator_id, platform, platform_video_id). Re-running discovery is idempotent.

    The lookup is creator-scoped on purpose: the original key was global
    (platform, video_id), which let a second creator inherit the first
    creator's row when both referenced the same video. See migration
    sql/210_creator_brain_ingestion.sql.
    """
    supa = get_supabase()
    existing = (
        supa.table("content_sources")
        .select("*")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .eq("platform_video_id", platform_video_id)
        .limit(1)
        .execute()
    )
    if existing.data:
        return existing.data[0]

    payload: dict[str, Any] = {
        "creator_id": creator_id,
        "platform": platform,
        "platform_video_id": platform_video_id,
        "original_url": original_url,
        "source_type": source_type,
    }
    if caption is not None:
        payload["caption"] = caption
    if apify_meta is not None:
        payload["apify_meta"] = apify_meta
    if published_at is not None:
        payload["published_at"] = published_at
    if author_handle is not None:
        payload["author_handle"] = author_handle
    if content_item_id is not None:
        payload["content_item_id"] = content_item_id

    try:
        result = supa.table("content_sources").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001
        # Concurrent writer won the unique index; re-read rather than fail.
        text = str(exc).lower()
        if "23505" not in text and "duplicate key" not in text:
            raise
        again = (
            supa.table("content_sources")
            .select("*")
            .eq("creator_id", creator_id)
            .eq("platform", platform)
            .eq("platform_video_id", platform_video_id)
            .limit(1)
            .execute()
        )
        if again.data:
            return again.data[0]
        raise
    if not result.data:
        raise RuntimeError("Supabase insert (content_sources) returned no data")
    return result.data[0]


def update_content_source(
    source_id: str,
    *,
    transcript: Optional[str] = None,
    transcript_model: Optional[str] = None,
    transcript_language: Optional[str] = None,
    processed_status: Optional[str] = None,
    approval_status: Optional[str] = None,
    error: Optional[str] = None,
) -> dict[str, Any]:
    supa = get_supabase()
    patch: dict[str, Any] = {}
    if transcript is not None:
        patch["transcript"] = transcript
    if transcript_model is not None:
        patch["transcript_model"] = transcript_model
    if transcript_language is not None:
        patch["transcript_language"] = transcript_language
    if processed_status is not None:
        patch["processed_status"] = processed_status
    if approval_status is not None:
        patch["approval_status"] = approval_status
    if error is not None:
        patch["error"] = error
    if not patch:
        raise ValueError("No fields to update")
    result = supa.table("content_sources").update(patch).eq("id", source_id).execute()
    if not result.data:
        raise RuntimeError("Supabase update (content_sources) returned no data")
    return result.data[0]


def list_content_sources(
    *,
    creator_id: Optional[str] = None,
    processed_status: Optional[str] = None,
    source_type: Optional[str] = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    supa = get_supabase()
    query = supa.table("content_sources").select("*")
    if creator_id is not None:
        query = query.eq("creator_id", creator_id)
    if processed_status is not None:
        query = query.eq("processed_status", processed_status)
    if source_type is not None:
        query = query.eq("source_type", source_type)
    result = query.order("created_at", desc=True).limit(limit).execute()
    return list(result.data or [])


def get_content_source(source_id: str) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("content_sources").select("*").eq("id", source_id).single().execute()
    )
    if not result.data:
        raise RuntimeError(f"content_source {source_id} not found")
    return result.data


# ─── content_chunks ─────────────────────────────────────────────────────


def insert_chunks(
    source_id: str,
    chunks: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Bulk-insert chunks for a source. Each `chunks` entry must include
    `chunk_index` and `chunk_text`; tag arrays default to empty.
    """
    supa = get_supabase()
    payload: list[dict[str, Any]] = []
    for chunk in chunks:
        row: dict[str, Any] = {
            "source_id": source_id,
            "chunk_index": chunk["chunk_index"],
            "chunk_text": chunk["chunk_text"],
            "chunk_type": chunk.get("chunk_type"),
            "exercise": chunk.get("exercise") or [],
            "muscle_group": chunk.get("muscle_group") or [],
            "equipment": chunk.get("equipment") or [],
            "goal": chunk.get("goal") or [],
            "approval_status": chunk.get("approval_status") or "pending",
        }
        # Creator Brain knowledge metadata (211). Omitted rather than sent as
        # null when absent, so the admin chatbot's inserts are unchanged.
        for key in ("topic", "posted_at", "engagement"):
            if chunk.get(key) is not None:
                row[key] = chunk[key]
        if chunk.get("is_creator_authored") is not None:
            row["is_creator_authored"] = bool(chunk["is_creator_authored"])
        payload.append(row)
    if not payload:
        return []
    result = supa.table("content_chunks").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (content_chunks) returned no data")
    return list(result.data)


def update_chunk_tags(
    chunk_id: str,
    *,
    exercise: list[str],
    muscle_group: list[str],
    equipment: list[str],
    goal: list[str],
) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("content_chunks")
        .update(
            {
                "exercise": exercise,
                "muscle_group": muscle_group,
                "equipment": equipment,
                "goal": goal,
            }
        )
        .eq("id", chunk_id)
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase update (content_chunks tags) returned no data")
    return result.data[0]


def list_chunks_for_source(source_id: str) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("content_chunks")
        .select("*")
        .eq("source_id", source_id)
        .order("chunk_index", desc=False)
        .execute()
    )
    return list(result.data or [])


def delete_chunks_for_source(source_id: str) -> int:
    """Drop every chunk for a source. Embeddings cascade.

    Lets a re-index be idempotent: a retry replaces the source's chunks instead
    of inserting a second copy alongside the first.
    """
    supa = get_supabase()
    result = supa.table("content_chunks").delete().eq("source_id", source_id).execute()
    return len(result.data or [])


def list_chunks_by_status(
    statuses: list[str], *, limit: int = 100, offset: int = 0
) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("content_chunks")
        .select("*, content_sources!inner(original_url, creator_id, platform)")
        .in_("approval_status", statuses)
        .order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    rows = list(result.data or [])
    if not rows:
        return rows

    creator_ids = list(
        {
            str(row.get("content_sources", {}).get("creator_id"))
            for row in rows
            if row.get("content_sources", {}).get("creator_id")
        }
    )
    creators_result = (
        supa.table("creators")
        .select("id, handle, display_name, avatar_url")
        .in_("id", creator_ids)
        .execute()
    )
    creators_by_id = {
        str(row["id"]): row for row in (creators_result.data or []) if row.get("id")
    }
    coaches_by_id = coaches_by_creator_ids(creator_ids)

    for row in rows:
        source = row.get("content_sources") or {}
        creator_id = str(source.get("creator_id") or "")
        creator = creators_by_id.get(creator_id) or {}
        coach = coaches_by_id.get(creator_id) or {}
        source["creator"] = {
            "id": creator_id or None,
            "handle": creator.get("handle"),
            "display_name": creator.get("display_name"),
            "avatar_url": creator.get("avatar_url"),
            "coach_name": coach.get("name"),
            "coach_handle": coach.get("handle"),
        }
        row["content_sources"] = source

    return rows


_CHUNK_REVIEW_FIELDS = {"chunk_text", "chunk_type", "exercise", "muscle_group", "equipment", "goal"}


_REVIEW_ACTION_TO_STATUS = {
    "approve": "approved",
    "reject": "rejected",
    "needs_review": "needs_review",
}


def bulk_review_chunks(
    chunk_ids: list[str],
    *,
    action: str,
    reviewer_notes: Optional[str] = None,
) -> int:
    """
    Apply the same review action to many chunks in one update. Returns the
    number of rows updated. No per-row edits — for that, use `review_chunk`.

    Use case: "Approve all visible" / "Reject all visible" in the admin UI,
    where the reviewer has eyeballed a filter view and wants to flip the
    whole batch in one shot.
    """
    if action not in _REVIEW_ACTION_TO_STATUS:
        raise ValueError(f"Unknown review action: {action}")
    cleaned_ids = [str(cid).strip() for cid in chunk_ids if str(cid).strip()]
    if not cleaned_ids:
        return 0

    patch: dict[str, Any] = {"approval_status": _REVIEW_ACTION_TO_STATUS[action]}
    if reviewer_notes is not None:
        patch["reviewer_notes"] = reviewer_notes

    supa = get_supabase()
    result = (
        supa.table("content_chunks")
        .update(patch)
        .in_("id", cleaned_ids)
        .execute()
    )
    return len(result.data or [])


def review_chunk(
    chunk_id: str,
    *,
    action: str,
    edits: Optional[dict[str, Any]] = None,
    reviewer_notes: Optional[str] = None,
) -> dict[str, Any]:
    """
    Apply an admin review action: approve / reject / needs_review. Optional
    `edits` dict can patch the same fields the original tagger writes (so an
    admin can fix a tag without re-running the LLM).
    """
    if action not in ("approve", "reject", "needs_review"):
        raise ValueError(f"Unknown review action: {action}")

    status_map = {
        "approve": "approved",
        "reject": "rejected",
        "needs_review": "needs_review",
    }
    patch: dict[str, Any] = {"approval_status": status_map[action]}
    if edits:
        for key, value in edits.items():
            if key in _CHUNK_REVIEW_FIELDS:
                patch[key] = value
    if reviewer_notes is not None:
        patch["reviewer_notes"] = reviewer_notes

    supa = get_supabase()
    result = supa.table("content_chunks").update(patch).eq("id", chunk_id).execute()
    if not result.data:
        raise RuntimeError(f"content_chunk {chunk_id} not found")
    return result.data[0]


# ─── content_embeddings ─────────────────────────────────────────────────


def upsert_embedding(
    *,
    chunk_id: str,
    embedding: list[float],
    model: str,
) -> dict[str, Any]:
    supa = get_supabase()
    existing = (
        supa.table("content_embeddings")
        .select("id")
        .eq("chunk_id", chunk_id)
        .limit(1)
        .execute()
    )
    payload = {"chunk_id": chunk_id, "embedding": embedding, "model": model}
    if existing.data:
        result = (
            supa.table("content_embeddings")
            .update({"embedding": embedding, "model": model})
            .eq("id", existing.data[0]["id"])
            .execute()
        )
    else:
        result = supa.table("content_embeddings").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase upsert (content_embeddings) returned no data")
    return result.data[0]


def chunks_missing_embeddings(limit: int = 200) -> list[dict[str, Any]]:
    """Pulls chunks that don't yet have an embedding row attached."""
    supa = get_supabase()
    # supabase-py doesn't have a clean LEFT JOIN ... IS NULL, so two queries.
    embedded = supa.table("content_embeddings").select("chunk_id").execute()
    embedded_ids = {row["chunk_id"] for row in (embedded.data or []) if row.get("chunk_id")}
    chunks = (
        supa.table("content_chunks")
        .select("id, chunk_text")
        .order("created_at", desc=False)
        .limit(limit)
        .execute()
    )
    return [row for row in (chunks.data or []) if row.get("id") not in embedded_ids]
