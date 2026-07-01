"""Per-profile coaching chat mute preferences."""

from __future__ import annotations

from typing import Any, Dict, List

from app.services.coaching_db import get_coaching_supabase

CHAT_KINDS = ("announcement", "general", "ask", "direct")


def _normalize_kind(chat_kind: str) -> str:
    kind = (chat_kind or "").strip().lower()
    if kind == "community":
        return "general"
    return kind


def list_mutes(profile_id: str) -> List[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_mutes")
        .select("coach_id, chat_kind, muted")
        .eq("profile_id", profile_id)
        .eq("muted", True)
        .execute()
        .data
        or []
    )
    return [
        {
            "coach_id": str(row.get("coach_id") or "").strip(),
            "chat_kind": _normalize_kind(str(row.get("chat_kind") or "")),
            "muted": bool(row.get("muted")),
        }
        for row in rows
        if row.get("coach_id") and row.get("chat_kind")
    ]


def is_muted(profile_id: str, coach_id: str, chat_kind: str) -> bool:
    kind = _normalize_kind(chat_kind)
    if not profile_id or not coach_id or kind not in CHAT_KINDS:
        return False
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_mutes")
        .select("muted")
        .eq("profile_id", profile_id)
        .eq("coach_id", coach_id)
        .eq("chat_kind", kind)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return False
    return bool(rows[0].get("muted"))


def set_mute(
    profile_id: str,
    coach_id: str,
    chat_kind: str,
    *,
    muted: bool,
) -> Dict[str, Any]:
    kind = _normalize_kind(chat_kind)
    if not profile_id or not coach_id or kind not in CHAT_KINDS:
        raise ValueError("invalid_mute_target")

    payload = {
        "profile_id": profile_id,
        "coach_id": coach_id,
        "chat_kind": kind,
        "muted": bool(muted),
    }
    (
        get_coaching_supabase()
        .table("coaching_chat_mutes")
        .upsert(payload, on_conflict="profile_id,coach_id,chat_kind")
        .execute()
    )
    return {"coach_id": coach_id, "chat_kind": kind, "muted": bool(muted)}
