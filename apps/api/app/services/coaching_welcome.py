"""Auto-send the coach's personal welcome DM when a client joins."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

WELCOME_WINDOW_DAYS = 14


def _first_name(
    name: Optional[str] = None, preferred_name: Optional[str] = None
) -> str:
    raw = (preferred_name or name or "").strip()
    if not raw:
        return "bro"
    return raw.split()[0] or "bro"


def build_personal_welcome_message(
    *,
    name: Optional[str] = None,
    preferred_name: Optional[str] = None,
) -> str:
    first = _first_name(name, preferred_name)
    return (
        f"Welcome {first}. We're hyped to have you in here. "
        "Fill out the intake, and we'll get you moving this week."
    )


def _client_identity_key(row: Dict[str, Any]) -> str:
    """Stable key for one real person across duplicate coaching_clients rows."""
    from app.services.coaching_cohort import _client_roster_dedupe_key

    return _client_roster_dedupe_key(row)


def _sibling_client_ids(client: Dict[str, Any]) -> List[str]:
    """All coaching_clients rows for the same person (Jacob/Nuno roster duplicates)."""
    from app.services.coaching_cohort import (
        _client_roster_dedupe_key,
        _jacob_nuno_coach_ids,
    )

    primary = str(client.get("id") or "").strip()
    ids: set[str] = {primary} if primary else set()
    dedupe_key = _client_roster_dedupe_key(client)
    if dedupe_key.startswith("id:"):
        return list(ids)

    coach_id = str(client.get("coach_id") or "")
    jn_ids = _jacob_nuno_coach_ids()
    coach_ids = sorted(jn_ids) if coach_id in jn_ids else ([coach_id] if coach_id else [])
    if not coach_ids:
        return list(ids)

    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_clients")
        .select("id, coach_id, profile_id, email, phone, name, preferred_name")
        .in_("coach_id", coach_ids)
        .limit(200)
        .execute()
        .data
        or []
    )
    for row in rows:
        if _client_roster_dedupe_key(row) != dedupe_key:
            continue
        rid = str(row.get("id") or "").strip()
        if rid:
            ids.add(rid)
    return list(ids)


def _propagate_welcome_sent(client: Dict[str, Any], sent_at: str) -> None:
    """Mark welcome sent on sibling rows for the same person (2:1 dual-coach rows)."""
    supa = get_coaching_supabase()
    sibling_ids = _sibling_client_ids(client)
    if not sibling_ids:
        return
    (
        supa.table("coaching_clients")
        .update({"coach_welcome_sent_at": sent_at})
        .in_("id", sibling_ids)
        .execute()
    )


def _dedupe_pending_welcome_rows(
    rows: List[Dict[str, Any]], *, prefer_coach_id: str
) -> List[Dict[str, Any]]:
    by_key: Dict[str, Dict[str, Any]] = {}
    for row in rows:
        key = _client_identity_key(row)
        prev = by_key.get(key)
        if not prev:
            by_key[key] = row
            continue
        if row.get("coach_welcome_sent_at") and not prev.get("coach_welcome_sent_at"):
            by_key[key] = row
        elif str(row.get("coach_id") or "") == prefer_coach_id:
            by_key[key] = row
    return [row for row in by_key.values() if not row.get("coach_welcome_sent_at")]


def _existing_welcome_timestamp(client: Dict[str, Any]) -> Optional[str]:
    """If a sibling row for this person was already welcomed, return its timestamp."""
    supa = get_coaching_supabase()
    sibling_ids = _sibling_client_ids(client)
    if not sibling_ids:
        return None
    rows = (
        supa.table("coaching_clients")
        .select("coach_welcome_sent_at")
        .in_("id", sibling_ids)
        .not_.is_("coach_welcome_sent_at", "null")
        .order("coach_welcome_sent_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return str(rows[0].get("coach_welcome_sent_at") or "") or None
    return None


def auto_welcome_client(coach_id: str, client_id: str) -> bool:
    """Send the personal welcome DM once. Returns True if sent on this call."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_clients")
        .select(
            "id, coach_id, name, preferred_name, coach_welcome_sent_at, "
            "profile_id, email, phone"
        )
        .eq("id", client_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows or rows[0].get("coach_welcome_sent_at"):
        return False

    client = rows[0]
    existing = _existing_welcome_timestamp(client)
    if existing:
        _propagate_welcome_sent(client, existing)
        return False

    message = build_personal_welcome_message(
        name=client.get("name"),
        preferred_name=client.get("preferred_name"),
    )
    try:
        from app.services import coaching_chat

        coaching_chat.send_direct_message_for_coach(
            coach_id, client_id, content=message
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "auto welcome failed coach=%s client=%s: %s", coach_id, client_id, exc
        )
        return False

    now = datetime.now(timezone.utc).isoformat()
    _propagate_welcome_sent(client, now)
    return True


def send_pending_welcomes(coach_id: str) -> Dict[str, Any]:
    """Catch up welcomes for recent clients who never got the auto DM."""
    from app.services.coaching_cohort import _jacob_nuno_coach_ids

    supa = get_coaching_supabase()
    cutoff = (
        datetime.now(timezone.utc) - timedelta(days=WELCOME_WINDOW_DAYS)
    ).isoformat()
    coach_ids = [coach_id]
    jn_ids = _jacob_nuno_coach_ids()
    if coach_id in jn_ids:
        coach_ids = sorted(jn_ids)

    rows = (
        supa.table("coaching_clients")
        .select(
            "id, coach_id, profile_id, email, phone, name, preferred_name, "
            "coach_welcome_sent_at, created_at"
        )
        .in_("coach_id", coach_ids)
        .is_("coach_welcome_sent_at", "null")
        .gte("created_at", cutoff)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
        .data
        or []
    )
    pending = _dedupe_pending_welcome_rows(rows, prefer_coach_id=coach_id)
    sent: List[str] = []
    seen: set[str] = set()
    for row in pending:
        identity = _client_identity_key(row)
        if identity in seen:
            continue
        seen.add(identity)
        cid = str(row.get("id") or "")
        row_coach = str(row.get("coach_id") or coach_id)
        if cid and auto_welcome_client(row_coach, cid):
            sent.append(cid)
    return {"sent": len(sent), "client_ids": sent}
