from __future__ import annotations

"""
FitFo Pro AI coach picker — one platform coach per user, 30-day switch lock.

Only coaches linked to ``coaching_coaches`` with approved corpus chunks are
eligible. Chat always resolves ``creator_id`` from the stored selection.
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services import corpus_db, creator_library_db
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

LOCK_DAYS = 30
MIN_APPROVED_CHUNKS = 1


class AiCoachSelectionError(RuntimeError):
    """Raised when a selection write is invalid (unknown coach, locked, etc.)."""


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_utc(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _locked_until_from_now() -> datetime:
    return _utc_now() + timedelta(days=LOCK_DAYS)


def list_eligible_coaches() -> list[dict[str, Any]]:
    """
    Platform coaches with at least ``MIN_APPROVED_CHUNKS`` approved corpus chunks.
    """
    creators = creator_library_db.list_creators_with_counts()
    coach_rows = corpus_db.coaches_by_creator_ids(
        [str(c["id"]) for c in creators if c.get("id")]
    )
    out: list[dict[str, Any]] = []
    for creator in creators:
        creator_id = str(creator.get("id") or "").strip()
        if not creator_id:
            continue
        corpus = creator.get("corpus_counts") or {}
        approved = int(corpus.get("approved_chunks") or 0)
        if approved < MIN_APPROVED_CHUNKS:
            continue
        coach = coach_rows.get(creator_id)
        if not coach:
            continue
        coach_name = (coach.get("name") or creator.get("display_name") or "").strip()
        handle = (coach.get("handle") or creator.get("handle") or "").strip()
        out.append(
            {
                "coach_id": str(coach["id"]),
                "creator_id": creator_id,
                "coach_name": coach_name or handle or "Coach",
                "handle": handle,
                "display_name": creator.get("display_name"),
                "avatar_url": creator.get("avatar_url"),
                "tagline": creator.get("tagline"),
                "approved_chunks": approved,
            }
        )
    out.sort(key=lambda row: (row.get("coach_name") or "").lower())
    return out


def _eligible_by_creator_id(creator_id: str) -> Optional[dict[str, Any]]:
    cleaned = str(creator_id or "").strip()
    if not cleaned:
        return None
    for row in list_eligible_coaches():
        if row.get("creator_id") == cleaned:
            return row
    return None


def get_selection(profile_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("user_ai_coach_selection")
        .select("profile_id, coach_id, creator_id, selected_at, locked_until")
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
    )
    row = result.data[0] if result.data else None
    if not row:
        return None
    return _enrich_selection_row(row)


def _enrich_selection_row(row: dict[str, Any]) -> dict[str, Any]:
    creator_id = str(row.get("creator_id") or "").strip()
    coach_meta = _eligible_by_creator_id(creator_id)
    locked_until = _parse_utc(row.get("locked_until"))
    now = _utc_now()
    can_switch = locked_until is None or now >= locked_until
    out = dict(row)
    out["can_switch"] = can_switch
    if locked_until is not None:
        out["locked_until"] = locked_until.isoformat()
    if coach_meta:
        out["coach_name"] = coach_meta.get("coach_name")
        out["handle"] = coach_meta.get("handle")
        out["avatar_url"] = coach_meta.get("avatar_url")
        out["tagline"] = coach_meta.get("tagline")
    return out


def set_selection(profile_id: str, *, creator_id: str) -> dict[str, Any]:
    eligible = _eligible_by_creator_id(creator_id)
    if eligible is None:
        raise AiCoachSelectionError(
            "That coach is not available for AI coaching yet. "
            "Pick a coach with an active knowledge base."
        )

    existing = get_selection(profile_id)
    target_creator = str(eligible["creator_id"])
    if existing:
        current_creator = str(existing.get("creator_id") or "").strip()
        if current_creator == target_creator:
            return existing
        if not existing.get("can_switch", False):
            locked_until = existing.get("locked_until") or "soon"
            raise AiCoachSelectionError(
                f"You can switch coaches after {locked_until}. "
                "Your pick is locked for 30 days."
            )

    locked_until = _locked_until_from_now()
    payload = {
        "profile_id": profile_id,
        "coach_id": eligible["coach_id"],
        "creator_id": eligible["creator_id"],
        "selected_at": _utc_now().isoformat(),
        "locked_until": locked_until.isoformat(),
    }
    supa = get_supabase()
    result = (
        supa.table("user_ai_coach_selection")
        .upsert(payload, on_conflict="profile_id")
        .execute()
    )
    row = result.data[0] if result.data else payload
    return _enrich_selection_row(row)


def resolve_creator_for_chat(
    profile_id: str,
    requested_creator_id: Optional[str] = None,
) -> tuple[str, dict[str, Any]]:
    """
    Return the creator_id and enriched selection for chat.

    Ignores a client ``requested_creator_id`` unless it matches the stored
    selection (prevents corpus hopping mid-lock).
    """
    selection = get_selection(profile_id)
    if selection is None:
        raise AiCoachSelectionError(
            "Pick an AI coach first. Open Coach and choose whose brain you want."
        )
    stored_creator = str(selection.get("creator_id") or "").strip()
    if not stored_creator:
        raise AiCoachSelectionError("AI coach selection is invalid. Pick a coach again.")
    requested = str(requested_creator_id or "").strip()
    if requested and requested != stored_creator:
        raise AiCoachSelectionError(
            "Your AI coach is locked for this month. "
            "You cannot switch brains mid-conversation."
        )
    return stored_creator, selection


__all__ = [
    "AiCoachSelectionError",
    "LOCK_DAYS",
    "get_selection",
    "list_eligible_coaches",
    "resolve_creator_for_chat",
    "set_selection",
]
