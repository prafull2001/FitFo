from __future__ import annotations

"""
Supabase reads/writes for the admin creator-workout library.

Mirrors the style of `corpus_db.py` / `supabase_db.py` (function-per-call,
explicit kwargs, surface RuntimeErrors). Backs the admin pipeline that turns
pasted creator video links into reviewable, taggable workouts.
"""

import logging
from typing import Any, Optional
from urllib.parse import urlparse

import httpx

from app.services.launch_creators import (
    LAUNCH_CREATOR_ROSTER,
    normalize_handle,
    seed_profile,
)
from app.services.supabase_db import (
    AVATAR_MAX_UPLOAD_BYTES,
    create_signed_download_url_for_path,
    detect_profile_image_payload,
    get_supabase,
    profile_avatar_public_url,
    upload_bytes_to_storage,
)

_log = logging.getLogger(__name__)

_EPHEMERAL_AVATAR_MARKERS = (
    "tiktokcdn",
    "cdninstagram",
    "fbcdn.net",
    "instagram.com",
)

_BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
    ),
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
}


# ─── creators ───────────────────────────────────────────────────────────

_CREATOR_PROFILE_SELECT = (
    "id, handle, display_name, platform, avatar_url, notes, "
    "coach_type, tagline, bio, accent_color, location, years_coaching, "
    "audience, certifications, specialties, training_styles, social_links, "
    "featured, sort_order, metadata"
)

_CREATOR_UPDATE_FIELDS = {
    "platform",
    "handle",
    "display_name",
    "avatar_url",
    "notes",
    "coach_type",
    "tagline",
    "bio",
    "accent_color",
    "location",
    "years_coaching",
    "audience",
    "certifications",
    "specialties",
    "training_styles",
    "social_links",
    "featured",
    "sort_order",
    "metadata",
}


def _creator_public_payload(creator: dict[str, Any]) -> dict[str, Any]:
    """Shape a ``creators`` row for the public mobile feed (no admin counts)."""
    return {
        "id": creator["id"],
        "handle": creator.get("handle"),
        "display_name": creator.get("display_name"),
        "platform": creator.get("platform"),
        "avatar_url": creator.get("avatar_url"),
        "coach_type": creator.get("coach_type"),
        "tagline": creator.get("tagline"),
        "bio": creator.get("bio"),
        "accent_color": creator.get("accent_color"),
        "location": creator.get("location"),
        "years_coaching": creator.get("years_coaching"),
        "audience": creator.get("audience"),
        "certifications": creator.get("certifications") or [],
        "specialties": creator.get("specialties") or [],
        "training_styles": creator.get("training_styles") or [],
        "social_links": creator.get("social_links") or {},
        "featured": bool(creator.get("featured")),
        "sort_order": creator.get("sort_order") or 0,
        "metadata": creator.get("metadata") or {},
        "workouts": [],
    }


_EXCLUDED_COACH_HANDLES = frozenset({"demo", "coach"})

_COACH_CREATOR_SELECT = (
    "id, name, brand_name, handle, bio, pitch, proof_line, photo_url, "
    "instagram_url, tiktok_url, youtube_url, creator_id, active, created_at"
)


def _coach_creator_profile(coach: dict[str, Any]) -> dict[str, Any]:
    profile: dict[str, Any] = {}
    bio = (coach.get("bio") or "").strip()
    if bio:
        profile["bio"] = bio
    tagline = (coach.get("pitch") or coach.get("proof_line") or "").strip()
    if tagline:
        profile["tagline"] = tagline
    social: dict[str, str] = {}
    for key, field in (
        ("tiktok", "tiktok_url"),
        ("instagram", "instagram_url"),
        ("youtube", "youtube_url"),
    ):
        url = (coach.get(field) or "").strip()
        if url:
            social[key] = url
    if social:
        profile["social_links"] = social
    return profile


def _link_coach_to_creator(coach_id: Any, creator_id: str) -> None:
    if not coach_id:
        return
    try:
        get_supabase().table("coaching_coaches").update({"creator_id": creator_id}).eq(
            "id", coach_id
        ).execute()
    except Exception as exc:
        _log.info("link coach %s to creator %s skipped: %s", coach_id, creator_id, exc)


def ensure_creator_for_coach(coach: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Return the linked ``creators`` row for a coach, creating one if needed."""
    from app.services import corpus_db

    creator_id = coach.get("creator_id")
    if creator_id:
        row = corpus_db.get_creator_by_id(str(creator_id))
        if row:
            return row

    handle = normalize_handle(str(coach.get("handle") or ""))
    if not handle or handle in _EXCLUDED_COACH_HANDLES:
        return None

    for platform in ("tiktok", "instagram"):
        existing = corpus_db.get_creator_by_handle(platform, handle)
        if existing:
            _link_coach_to_creator(coach.get("id"), str(existing["id"]))
            return existing

    display_name = (coach.get("name") or coach.get("brand_name") or "").strip() or None
    avatar_url = (coach.get("photo_url") or "").strip() or None
    creator = create_creator(
        platform="tiktok",
        handle=handle,
        display_name=display_name,
        avatar_url=avatar_url,
        profile=_coach_creator_profile(coach) or None,
    )
    _link_coach_to_creator(coach.get("id"), str(creator["id"]))
    return creator


def _list_coaching_coaches() -> list[dict[str, Any]]:
    supa = get_supabase()
    try:
        rows = (
            supa.table("coaching_coaches")
            .select(_COACH_CREATOR_SELECT)
            .not_.is_("handle", "null")
            .neq("handle", "")
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.info("list coaching coaches skipped: %s", exc)
        return []

    out: list[dict[str, Any]] = []
    for row in rows:
        handle = normalize_handle(str(row.get("handle") or ""))
        if not handle or handle in _EXCLUDED_COACH_HANDLES:
            continue
        out.append(row)
    return out


def ensure_launch_creators() -> None:
    """Upsert every launch-roster coach into ``creators`` (idempotent)."""
    for seed in LAUNCH_CREATOR_ROSTER:
        handle = normalize_handle(seed["handle"])
        profile = seed_profile(seed)
        display_name = seed.get("display_name")

        existing = (
            get_supabase()
            .table("creators")
            .select("*")
            .eq("platform", "tiktok")
            .eq("handle", handle)
            .limit(1)
            .execute()
        )
        if existing.data:
            row = existing.data[0]
            patch: dict[str, Any] = {}
            for key, value in profile.items():
                if key not in _CREATOR_UPDATE_FIELDS:
                    continue
                current = row.get(key)
                if current in (None, "", [], {}):
                    patch[key] = value
                elif key == "social_links" and isinstance(current, dict) and isinstance(value, dict):
                    merged = dict(current)
                    changed = False
                    for link_key, link_val in value.items():
                        if link_val and not merged.get(link_key):
                            merged[link_key] = link_val
                            changed = True
                    if changed:
                        patch[key] = merged
            if not (row.get("display_name") or "").strip() and display_name:
                patch["display_name"] = display_name
            seed_avatar = profile.get("avatar_url")
            current_avatar = (row.get("avatar_url") or "").strip()
            stale_avatars = {
                "/assets/team/jacob.jpg",
                "/assets/team/nuno.png",
            }
            if seed_avatar and current_avatar in stale_avatars:
                patch["avatar_url"] = seed_avatar
            if patch:
                get_supabase().table("creators").update(patch).eq("id", row["id"]).execute()
            continue

        create_creator(
            platform="tiktok",
            handle=handle,
            display_name=display_name,
            profile=profile,
        )


def link_coaching_coaches_to_creators() -> None:
    """Match ``coaching_coaches`` rows to ``creators`` by handle; set creator_id."""
    try:
        supa = get_supabase()
        creators = supa.table("creators").select("id, handle, platform").execute().data or []
        by_handle: dict[str, str] = {}
        for row in creators:
            handle = normalize_handle(str(row.get("handle") or ""))
            if handle and row.get("id"):
                by_handle[handle] = str(row["id"])

        coaches = (
            supa.table("coaching_coaches")
            .select("id, handle, creator_id")
            .execute()
            .data
            or []
        )
        for coach in coaches:
            coach_id = coach.get("id")
            handle = normalize_handle(str(coach.get("handle") or ""))
            creator_id = by_handle.get(handle)
            if not coach_id or not creator_id:
                continue
            if coach.get("creator_id") == creator_id:
                continue
            supa.table("coaching_coaches").update({"creator_id": creator_id}).eq(
                "id", coach_id
            ).execute()
    except Exception as exc:
        _log.info("link_coaching_coaches_to_creators skipped: %s", exc)


def resolve_creator_for_coach(coach: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Find the linked ``creators`` row for a coaching dashboard coach."""
    from app.services import corpus_db

    ensure_launch_creators()
    link_coaching_coaches_to_creators()

    creator_id = coach.get("creator_id")
    if creator_id:
        return corpus_db.get_creator_by_id(str(creator_id))

    handle = normalize_handle(str(coach.get("handle") or ""))
    if not handle:
        return None

    for platform in ("tiktok", "instagram"):
        creator = corpus_db.get_creator_by_handle(platform, handle)
        if creator:
            coach_id = coach.get("id")
            if coach_id:
                try:
                    get_supabase().table("coaching_coaches").update(
                        {"creator_id": creator["id"]}
                    ).eq("id", coach_id).execute()
                except Exception:
                    pass
            return creator
    return None


def list_creators_with_counts() -> list[dict[str, Any]]:
    """
    Return FitFo coaches from ``coaching_coaches`` with linked ``creators`` rows
    and library workout counts. Two queries (supabase-py has no clean GROUP BY)
    joined in Python — coach volume is small.
    """
    supa = get_supabase()
    coaches = _list_coaching_coaches()
    creators: list[dict[str, Any]] = []
    for coach in coaches:
        creator = ensure_creator_for_coach(coach)
        if creator:
            creators.append(dict(creator))

    workouts = (
        supa.table("library_workouts")
        .select("creator_id, approval_status, processing_status")
        .execute()
    )

    counts: dict[str, dict[str, int]] = {}
    for row in workouts.data or []:
        cid = row.get("creator_id")
        if not cid:
            continue
        bucket = counts.setdefault(
            cid, {"total": 0, "approved": 0, "pending": 0, "ready": 0}
        )
        bucket["total"] += 1
        if row.get("approval_status") == "approved":
            bucket["approved"] += 1
        if row.get("approval_status") == "pending":
            bucket["pending"] += 1
        if row.get("processing_status") == "ready":
            bucket["ready"] += 1

    out: list[dict[str, Any]] = []
    creator_ids = [str(c["id"]) for c in creators if c.get("id")]
    from app.services import corpus_db

    corpus_counts = corpus_db.corpus_counts_by_creator(creator_ids)
    empty_corpus = {"sources": 0, "chunks": 0, "approved_chunks": 0}
    for creator in creators:
        creator["counts"] = counts.get(
            creator["id"], {"total": 0, "approved": 0, "pending": 0, "ready": 0}
        )
        creator["corpus_counts"] = corpus_counts.get(str(creator["id"]), empty_corpus)
        out.append(creator)
    return out


def create_creator(
    *,
    platform: str,
    handle: str,
    display_name: Optional[str] = None,
    avatar_url: Optional[str] = None,
    profile: Optional[dict[str, Any]] = None,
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

    payload: dict[str, Any] = {"platform": platform, "handle": cleaned_handle}
    if display_name is not None:
        payload["display_name"] = display_name
    if avatar_url is not None:
        payload["avatar_url"] = avatar_url
    if profile:
        for key, value in profile.items():
            if key in _CREATOR_UPDATE_FIELDS:
                payload[key] = value

    result = supa.table("creators").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (creators) returned no data")
    return result.data[0]


def _avatar_bucket() -> str:
    import os

    return (os.environ.get("SUPABASE_AVATAR_BUCKET") or "profile-avatars").strip()


def creator_avatar_storage_path(creator_id: str) -> str:
    return f"creators/{creator_id}/avatar"


def upload_creator_avatar_bytes(creator_id: str, data: bytes) -> str:
    """Store a validated JPEG/PNG/WebP in Supabase and return its public URL."""
    if len(data) > AVATAR_MAX_UPLOAD_BYTES:
        raise ValueError("Photo must be smaller than 2.5 MB.")
    content_type = detect_profile_image_payload(data)
    bucket = _avatar_bucket()
    path = creator_avatar_storage_path(creator_id)
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def _is_hosted_avatar_url(url: str) -> bool:
    """True when the avatar already lives on our Supabase storage."""
    bucket = _avatar_bucket().lower()
    host = (urlparse(url).netloc or "").lower()
    return bucket in host or "supabase.co" in host


def _is_external_avatar_url(url: str) -> bool:
    cleaned = (url or "").strip()
    return cleaned.startswith("http") and not _is_hosted_avatar_url(cleaned)


def _mirror_avatar_url_to_storage(creator_id: str, url: str) -> Optional[str]:
    """Fetch a third-party avatar and store a permanent copy in Supabase."""
    cleaned = url.strip()
    if not _is_external_avatar_url(cleaned):
        return None

    referer = "https://www.tiktok.com/"
    if "instagram" in cleaned.lower():
        referer = "https://www.instagram.com/"

    try:
        with httpx.Client(timeout=20.0, follow_redirects=True) as client:
            response = client.get(
                cleaned,
                headers={**_BROWSER_HEADERS, "Referer": referer},
            )
        if response.status_code != 200 or not response.content:
            _log.warning(
                "avatar mirror failed for creator %s: HTTP %s",
                creator_id,
                response.status_code,
            )
            return None
        return upload_creator_avatar_bytes(creator_id, response.content)
    except Exception as exc:
        _log.warning("avatar mirror failed for creator %s: %s", creator_id, exc)
        return None


def update_creator(creator_id: str, *, fields: dict[str, Any]) -> dict[str, Any]:
    """
    Patch an existing creator's editable info. Only whitelisted columns are
    touched; `handle` is normalized the same way as on insert. Surfaces a
    ValueError on bad input and RuntimeError when the row doesn't exist.
    """
    patch: dict[str, Any] = {}
    for key, value in fields.items():
        if key not in _CREATOR_UPDATE_FIELDS:
            continue
        if key == "handle" and isinstance(value, str):
            cleaned = value.lstrip("@").strip().lower()
            if not cleaned:
                raise ValueError("Empty creator handle")
            patch[key] = cleaned
        else:
            patch[key] = value

    avatar_url = patch.get("avatar_url")
    if isinstance(avatar_url, str) and _is_external_avatar_url(avatar_url):
        mirrored = _mirror_avatar_url_to_storage(creator_id, avatar_url)
        if mirrored:
            patch["avatar_url"] = mirrored

    if not patch:
        raise ValueError("No creator fields to update")

    supa = get_supabase()
    result = supa.table("creators").update(patch).eq("id", creator_id).execute()
    if not result.data:
        raise RuntimeError(f"creator {creator_id} not found")
    return result.data[0]


def delete_creator(creator_id: str) -> None:
    """
    Permanently delete a creator and all of their library workouts. Raises
    RuntimeError when the creator doesn't exist.
    """
    supa = get_supabase()
    supa.table("library_workouts").delete().eq("creator_id", creator_id).execute()
    result = supa.table("creators").delete().eq("id", creator_id).execute()
    if not result.data:
        raise RuntimeError(f"creator {creator_id} not found")


# ─── library_workouts ───────────────────────────────────────────────────


def insert_queued_workouts(
    urls: list[str],
    *,
    creator_id: Optional[str] = None,
) -> list[dict[str, Any]]:
    """
    Bulk-insert one `queued` row per URL. Dedupes within the batch. Rows start
    with no platform_video_id (the worker fills it once resolved), so the
    partial unique index never blocks the queue. The orchestrator skips
    already-ingested videos by checking platform_video_id later.

    `platform` is inferred per URL so a batch can mix TikTok + Instagram.
    """
    from app.services import url_detection

    seen: set[str] = set()
    payload: list[dict[str, Any]] = []
    for raw in urls:
        url = (raw or "").strip()
        if not url or url in seen:
            continue
        seen.add(url)
        platform = url_detection.detect_source(url) or "tiktok"
        row: dict[str, Any] = {
            "source_url": url,
            "platform": platform,
            "processing_status": "queued",
            "approval_status": "pending",
        }
        if creator_id:
            row["creator_id"] = creator_id
        payload.append(row)

    if not payload:
        return []
    result = supa_insert("library_workouts", payload)
    return result


def supa_insert(table: str, payload: list[dict[str, Any]]) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = supa.table(table).insert(payload).execute()
    if not result.data:
        raise RuntimeError(f"Supabase insert ({table}) returned no data")
    return list(result.data)


def get_library_workout(workout_id: str) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("library_workouts").select("*").eq("id", workout_id).single().execute()
    )
    if not result.data:
        raise RuntimeError(f"library_workout {workout_id} not found")
    return result.data


def find_by_platform_video_id(
    platform: str, platform_video_id: str
) -> Optional[dict[str, Any]]:
    """Used for idempotency: has this exact video already been ingested?"""
    supa = get_supabase()
    result = (
        supa.table("library_workouts")
        .select("*")
        .eq("platform", platform)
        .eq("platform_video_id", platform_video_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


_WORKER_FIELDS = {
    "platform_video_id",
    "title",
    "plan",
    "transcript",
    "caption",
    "thumbnail_path",
    "thumbnail_url",
    "workout_type",
    "muscle_groups",
    "goals",
    "equipment",
    "error",
    "provider_meta",
    "creator_id",
    "approval_status",
}


def update_processing(
    workout_id: str,
    *,
    processing_status: Optional[str] = None,
    **fields: Any,
) -> dict[str, Any]:
    """Worker-side update: advance processing_status and write result fields."""
    patch: dict[str, Any] = {}
    if processing_status is not None:
        patch["processing_status"] = processing_status
    for key, value in fields.items():
        if key in _WORKER_FIELDS and value is not None:
            patch[key] = value
    if not patch:
        raise ValueError("No fields to update")
    supa = get_supabase()
    result = (
        supa.table("library_workouts").update(patch).eq("id", workout_id).execute()
    )
    if not result.data:
        raise RuntimeError(f"library_workout {workout_id} not found")
    return result.data[0]


def _signed_thumbnail(row: dict[str, Any]) -> Optional[str]:
    """A manual thumbnail_url wins; else sign the stored poster path."""
    manual = row.get("thumbnail_url")
    if isinstance(manual, str) and manual.startswith("http"):
        return manual
    import os

    path = row.get("thumbnail_path")
    if isinstance(path, str) and path.strip():
        bucket = (os.environ.get("SUPABASE_STORAGE_BUCKET") or "raw-media").strip()
        return create_signed_download_url_for_path(bucket=bucket, path=path.strip())
    return None


def _with_thumbnail(row: dict[str, Any]) -> dict[str, Any]:
    row = dict(row)
    row["thumbnail_display_url"] = _signed_thumbnail(row)
    return row


def list_library_workouts(
    *,
    processing_status: Optional[list[str]] = None,
    approval_status: Optional[list[str]] = None,
    creator_id: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> list[dict[str, Any]]:
    supa = get_supabase()
    query = supa.table("library_workouts").select("*, creators(handle, display_name)")
    if processing_status:
        query = query.in_("processing_status", processing_status)
    if approval_status:
        query = query.in_("approval_status", approval_status)
    if creator_id:
        query = query.eq("creator_id", creator_id)
    result = (
        query.order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    return [_with_thumbnail(row) for row in (result.data or [])]


def status_counts(creator_id: Optional[str] = None) -> dict[str, int]:
    """
    Aggregate processing + approval status counts for the live progress header.
    """
    supa = get_supabase()
    query = supa.table("library_workouts").select(
        "processing_status, approval_status"
    )
    if creator_id:
        query = query.eq("creator_id", creator_id)
    result = query.execute()

    counts: dict[str, int] = {}
    for row in result.data or []:
        ps = row.get("processing_status")
        if ps:
            counts[ps] = counts.get(ps, 0) + 1
        # Surface "pending approval but already processed" distinctly.
        if ps == "ready" and row.get("approval_status") == "approved":
            counts["approved"] = counts.get("approved", 0) + 1
    return counts


_REVIEW_ACTION_TO_STATUS = {
    "approve": "approved",
    "reject": "rejected",
    "needs_review": "needs_review",
}

_REVIEW_EDIT_FIELDS = {
    "title",
    "plan",
    "muscle_groups",
    "goals",
    "equipment",
    "thumbnail_url",
    "creator_id",
}


def review_workout(
    workout_id: str,
    *,
    action: str,
    edits: Optional[dict[str, Any]] = None,
    reviewer_notes: Optional[str] = None,
) -> dict[str, Any]:
    """Apply an admin review action (approve / reject / needs_review) + edits."""
    if action not in _REVIEW_ACTION_TO_STATUS:
        raise ValueError(f"Unknown review action: {action}")
    patch: dict[str, Any] = {"approval_status": _REVIEW_ACTION_TO_STATUS[action]}
    if edits:
        for key, value in edits.items():
            if key in _REVIEW_EDIT_FIELDS:
                patch[key] = value
    if reviewer_notes is not None:
        patch["reviewer_notes"] = reviewer_notes

    supa = get_supabase()
    result = (
        supa.table("library_workouts").update(patch).eq("id", workout_id).execute()
    )
    if not result.data:
        raise RuntimeError(f"library_workout {workout_id} not found")
    return _with_thumbnail(result.data[0])


def bulk_review_workouts(
    workout_ids: list[str],
    *,
    action: str,
    reviewer_notes: Optional[str] = None,
) -> int:
    """Apply one review action to many workouts. Returns rows updated."""
    if action not in _REVIEW_ACTION_TO_STATUS:
        raise ValueError(f"Unknown review action: {action}")
    cleaned = [str(i).strip() for i in workout_ids if str(i).strip()]
    if not cleaned:
        return 0
    patch: dict[str, Any] = {"approval_status": _REVIEW_ACTION_TO_STATUS[action]}
    if reviewer_notes is not None:
        patch["reviewer_notes"] = reviewer_notes
    supa = get_supabase()
    result = (
        supa.table("library_workouts").update(patch).in_("id", cleaned).execute()
    )
    return len(result.data or [])


def list_approved_grouped_by_creator() -> list[dict[str, Any]]:
    """
    Public mobile feed: creators grouped with their approved + ready workouts.

    Every row in ``creators`` is included so the Coaches list can surface a
    coach before their first workout is approved. Workouts with no assigned
    creator are skipped. Thumbnails are signed on read. Creators ordered by
    handle; workouts newest-first within each creator.
    """
    ensure_launch_creators()
    link_coaching_coaches_to_creators()
    supa = get_supabase()
    rows = (
        supa.table("library_workouts")
        .select(f"*, creators({_CREATOR_PROFILE_SELECT})")
        .eq("approval_status", "approved")
        .eq("processing_status", "ready")
        .order("created_at", desc=True)
        .execute()
    )

    grouped: dict[str, dict[str, Any]] = {}
    for row in rows.data or []:
        creator = row.get("creators")
        if not isinstance(creator, dict) or not creator.get("id"):
            continue
        cid = creator["id"]
        bucket = grouped.get(cid)
        if bucket is None:
            bucket = _creator_public_payload(creator)
            grouped[cid] = bucket
        bucket["workouts"].append(
            {
                "id": row["id"],
                "title": row.get("title"),
                "plan": row.get("plan"),
                "caption": row.get("caption"),
                "source_url": row.get("source_url"),
                "thumbnail_url": _signed_thumbnail(row),
                "workout_type": row.get("workout_type"),
                "muscle_groups": row.get("muscle_groups") or [],
                "goals": row.get("goals") or [],
                "equipment": row.get("equipment") or [],
            }
        )

    # Coaches without approved workouts yet still appear in the mobile feed.
    all_creators = (
        supa.table("creators")
        .select(_CREATOR_PROFILE_SELECT)
        .order("handle", desc=False)
        .execute()
    )
    for creator in all_creators.data or []:
        cid = creator.get("id")
        if not cid or cid in grouped:
            continue
        grouped[cid] = _creator_public_payload(creator)

    return sorted(
        grouped.values(),
        key=lambda c: (
            not bool(c.get("featured")),
            c.get("sort_order") or 0,
            c.get("handle") or "",
        ),
    )


def list_ids_by_processing_status(statuses: list[str], *, limit: int = 500) -> list[str]:
    """Return library_workout ids in the given processing statuses (newest first)."""
    supa = get_supabase()
    result = (
        supa.table("library_workouts")
        .select("id")
        .in_("processing_status", statuses)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return [row["id"] for row in (result.data or []) if row.get("id")]


def requeue_workout(workout_id: str) -> dict[str, Any]:
    """Reset a failed (or any) row back to `queued` so the worker reprocesses."""
    supa = get_supabase()
    result = (
        supa.table("library_workouts")
        .update({"processing_status": "queued", "error": None})
        .eq("id", workout_id)
        .execute()
    )
    if not result.data:
        raise RuntimeError(f"library_workout {workout_id} not found")
    return result.data[0]
