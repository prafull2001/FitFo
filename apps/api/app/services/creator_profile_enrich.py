"""Best-effort social profile fetch for admin ``creators`` rows."""

from __future__ import annotations

import logging
from typing import Any, Optional

from app.services import coaching_social, corpus_db, creator_library_db
from app.services.launch_creators import LAUNCH_CREATOR_ROSTER, normalize_handle, roster_handles
from app.services.supabase_db import AVATAR_MAX_UPLOAD_BYTES

_log = logging.getLogger(__name__)


def _is_sparse(creator: dict[str, Any]) -> bool:
    bio = (creator.get("bio") or "").strip()
    avatar = (creator.get("avatar_url") or "").strip()
    if not bio:
        return True
    if not avatar:
        return True
    if avatar.startswith("/assets/"):
        return True
    return False


async def enrich_creator_from_social(
    creator_id: str,
    *,
    force: bool = False,
) -> dict[str, Any]:
    """Pull TikTok/Instagram public profile into a creator row. Returns summary."""
    creator = corpus_db.get_creator_by_id(creator_id)
    if not creator:
        return {"found": False, "creator_id": creator_id, "error": "not_found"}

    if not force and not _is_sparse(creator):
        return {
            "found": True,
            "creator_id": creator_id,
            "skipped": True,
            "reason": "already_enriched",
        }

    platform = (creator.get("platform") or "tiktok").strip().lower()
    handle = normalize_handle(str(creator.get("handle") or ""))
    if not handle:
        return {"found": False, "creator_id": creator_id, "error": "missing_handle"}

    result = await coaching_social.fetch_creator_profile(platform, handle)
    if not result.get("found"):
        return {
            "found": False,
            "creator_id": creator_id,
            "platform": platform,
            "handle": handle,
            "error": result.get("error"),
        }

    patch: dict[str, Any] = {}
    if result.get("name") and (force or not (creator.get("display_name") or "").strip()):
        patch["display_name"] = str(result["name"]).strip()
    if result.get("bio") and (force or not (creator.get("bio") or "").strip()):
        patch["bio"] = str(result["bio"]).strip()
    if result.get("avatar_url") and (force or _is_sparse(creator)):
        avatar_url = str(result["avatar_url"]).strip()
        patch["avatar_url"] = avatar_url

    suggested = result.get("suggested_social_links") or {}
    if isinstance(suggested, dict) and suggested:
        links = dict(creator.get("social_links") or {})
        for key in ("tiktok", "instagram", "youtube", "website"):
            if not links.get(key) and suggested.get(key):
                links[key] = suggested[key]
        patch["social_links"] = links

    if patch:
        creator_library_db.update_creator(creator_id, fields=patch)
        avatar_url = patch.get("avatar_url")
        if isinstance(avatar_url, str) and avatar_url.startswith(("http://", "https://")):
            try:
                data = await coaching_social.download_remote_image(
                    avatar_url,
                    max_bytes=AVATAR_MAX_UPLOAD_BYTES,
                )
                if data:
                    mirrored = creator_library_db.upload_creator_avatar_bytes(
                        creator_id, data
                    )
                    creator_library_db.update_creator(
                        creator_id, fields={"avatar_url": mirrored}
                    )
            except Exception as exc:  # noqa: BLE001
                _log.info("creator avatar mirror failed for %s: %s", creator_id, exc)

    return {
        "found": True,
        "creator_id": creator_id,
        "platform": platform,
        "handle": handle,
        "updated_fields": sorted(patch.keys()),
    }


async def enrich_sparse_coach_creators(*, limit: int = 6) -> list[dict[str, Any]]:
    """Background job: enrich coach-linked creators that still lack bio/avatar."""
    results: list[dict[str, Any]] = []
    for coach in creator_library_db._list_coaching_coaches():
        if len(results) >= limit:
            break
        creator = creator_library_db.ensure_creator_for_coach(coach)
        if not creator or not _is_sparse(creator):
            continue
        handle = normalize_handle(str(creator.get("handle") or ""))
        try:
            results.append(await enrich_creator_from_social(str(creator["id"])))
        except Exception as exc:  # noqa: BLE001
            _log.warning("enrich failed for @%s: %s", handle, exc)
            results.append(
                {
                    "found": False,
                    "creator_id": creator.get("id"),
                    "handle": handle,
                    "error": str(exc)[:120],
                }
            )
    return results


async def enrich_sparse_launch_creators(*, limit: int = 6) -> list[dict[str, Any]]:
    """Background job: enrich roster creators that still lack a social bio/avatar."""
    handles = roster_handles()
    results: list[dict[str, Any]] = []
    for seed in LAUNCH_CREATOR_ROSTER:
        if len(results) >= limit:
            break
        handle = normalize_handle(seed["handle"])
        creator = corpus_db.get_creator_by_handle("tiktok", handle)
        if not creator or handle not in handles:
            continue
        if not _is_sparse(creator):
            continue
        try:
            results.append(await enrich_creator_from_social(str(creator["id"])))
        except Exception as exc:  # noqa: BLE001
            _log.warning("enrich failed for @%s: %s", handle, exc)
            results.append(
                {
                    "found": False,
                    "creator_id": creator.get("id"),
                    "handle": handle,
                    "error": str(exc)[:120],
                }
            )
    return results


def creator_public_shape(creator: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if not creator:
        return None
    return {
        "id": creator.get("id"),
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
    }
