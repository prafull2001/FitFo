"""Program message notes — chat asks surfaced in the program editor.

When a coach opens the program editor for a client, remind them of what the
client actually asked for in chat since the coach last built or edited their
program: split preferences ("wants PPLPPL"), schedule ("rest day Saturday"),
focus areas ("back, triceps, chest"), exercise likes/dislikes, injuries, and
nutrition targets. An LLM extracts these from the direct thread; the result is
cached per (coach, client) and only recomputed when a new message arrives or the
program is updated.

The card is passive — it never edits the program. It just reminds.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_chat, coaching_chat_store, coaching_programs, llm_json
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_WINDOW_MESSAGES = 40
_MAX_MESSAGE_CHARS = 700

# Categories the card groups by; anything else is clamped to "other".
_CATEGORIES = {
    "split",
    "schedule",
    "focus",
    "exercise_pref",
    "injury",
    "nutrition",
    "other",
}

_SYSTEM_PROMPT = """You extract the program- and nutrition-relevant requests a fitness coaching client has made in chat, so their coach is reminded of them while building the client's next training program.

You are given recent messages (newest last) with ids and roles (client/coach). Extract ONLY concrete asks or preferences the CLIENT expressed that should shape their training program or nutrition. Examples: a training split ("wants PPLPPL"), which days they train or rest ("rest day Saturday", "lifts before work, keep them short"), muscle groups to focus ("focus back, triceps, chest"), exercise likes/dislikes, equipment limits, injuries/pain, and nutrition targets (calories/deficit, protein, diet preferences).

Rules:
- Only include things the CLIENT actually said. Never invent.
- Ignore small talk, general status updates ("good week of training"), and things that imply no change to the program.
- If the coach already fully handled a request AND the client didn't restate it, you may skip it.
- Each note's "text" is a short imperative/summary phrase, max ~12 words (e.g. "Wants PPLPPL split", "Rest day Saturday", "Focus back, triceps, chest", "Keep lifts short — trains before work", "Protein ~180g").
- Every note MUST set "source_message_id" to the id of the client message it came from, and "source_excerpt" to a short quote (<=140 chars) from that message.
- category must be one of: split, schedule, focus, exercise_pref, injury, nutrition, other.
- Return at most 8 notes, most important first. If there are no actionable asks, return an empty list.

Return JSON only: {"notes": [{"text": string, "category": string, "source_message_id": string, "source_excerpt": string}]}
"""


def _parse_ts(value: Any) -> Optional[datetime]:
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _same_instant(a: Any, b: Any) -> bool:
    """Timestamp equality tolerant to format round-trips (Z vs +00:00, precision)."""
    da, db = _parse_ts(a), _parse_ts(b)
    if da is None and db is None:
        return True
    if da is None or db is None:
        return False
    return abs((da - db).total_seconds()) < 1.0


def _program_updated_at(client_id: str) -> Optional[str]:
    """The client's current program's updated_at (the "last built" anchor)."""
    try:
        programs = coaching_programs.list_client_programs(client_id)
    except Exception as exc:  # noqa: BLE001 — no program is fine
        _LOG.debug("program-notes program lookup failed client=%s: %s", client_id, exc)
        return None
    if not programs:
        return None
    # list_client_programs sorts active first, then newest — the first row is the
    # one the coach is editing.
    return programs[0].get("updated_at") or programs[0].get("created_at")


def _cache_row(coach_id: str, client_id: str) -> Optional[Dict[str, Any]]:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_program_message_notes")
            .select("since_at, latest_message_id, message_count, notes, generated_at")
            .eq("coach_id", coach_id)
            .eq("client_id", client_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception as exc:  # noqa: BLE001 — cache is best-effort
        _LOG.debug("program-notes cache read failed client=%s: %s", client_id, exc)
        return None


def _write_cache(
    coach_id: str,
    client_id: str,
    *,
    since_at: Optional[str],
    latest_message_id: Optional[str],
    message_count: int,
    notes: List[Dict[str, Any]],
) -> Optional[str]:
    generated_at = datetime.now(timezone.utc).isoformat()
    payload = {
        "coach_id": coach_id,
        "client_id": client_id,
        "since_at": since_at,
        "latest_message_id": latest_message_id,
        "message_count": message_count,
        "notes": notes,
        "generated_at": generated_at,
    }
    try:
        get_coaching_supabase().table("coaching_program_message_notes").upsert(
            payload, on_conflict="coach_id,client_id"
        ).execute()
    except Exception as exc:  # noqa: BLE001 — never block on cache write
        _LOG.debug("program-notes cache write failed client=%s: %s", client_id, exc)
    return generated_at


def _clean_notes(raw: Any, valid_message_ids: set[str]) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    cleaned: List[Dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        source_id = str(item.get("source_message_id") or "").strip() or None
        if source_id and source_id not in valid_message_ids:
            source_id = None  # drop hallucinated ids rather than link nowhere
        category = str(item.get("category") or "").strip().lower()
        if category not in _CATEGORIES:
            category = "other"
        cleaned.append(
            {
                "text": text[:120],
                "category": category,
                "source_message_id": source_id,
                "source_excerpt": str(item.get("source_excerpt") or "").strip()[:140] or None,
            }
        )
        if len(cleaned) >= 8:
            break
    return cleaned


def _windowed_messages(
    formatted: List[Mapping[str, Any]], since_at: Optional[str]
) -> List[Dict[str, Any]]:
    """Messages after the last program update, capped to the recent window."""
    since_dt = _parse_ts(since_at)
    out: List[Dict[str, Any]] = []
    for message in formatted:
        created = _parse_ts(message.get("created_at"))
        if since_dt is not None and created is not None and created <= since_dt:
            continue
        author = message.get("author") or {}
        body = str(message.get("content") or "").strip()
        if not body:
            continue
        out.append(
            {
                "id": str(message.get("id") or ""),
                "role": "coach" if author.get("is_coach") else "client",
                "text": body[:_MAX_MESSAGE_CHARS],
            }
        )
    return out[-_WINDOW_MESSAGES:]


async def get_program_notes(
    coach: Mapping[str, Any], client_id: str
) -> Dict[str, Any]:
    """Return the cached-or-freshly-extracted program asks for a client.

    Raises PermissionError when the client isn't the coach's. Never raises on LLM
    failure — returns an empty note list with ``stale: true`` so the editor is
    never blocked.
    """
    coach_id = str(coach["id"])
    if not coaching_chat._coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")

    since_at = _program_updated_at(client_id)

    client_ids, coach_ids = coaching_chat._direct_thread_scope(coach_id, client_id)
    rows = coaching_chat_store.list_direct_messages_for_pairs(coach_ids, client_ids)
    chat_messages = coaching_chat_store.to_chat_messages(rows, coach_id=coach_id)
    formatted = [coaching_chat.format_chat_message(m) for m in chat_messages]

    latest_message_id = str(formatted[-1].get("id") or "") if formatted else None
    windowed = _windowed_messages(formatted, since_at)
    client_lines = [m for m in windowed if m["role"] == "client"]

    cached = _cache_row(coach_id, client_id)
    if (
        cached is not None
        and (cached.get("latest_message_id") or None) == (latest_message_id or None)
        and _same_instant(cached.get("since_at"), since_at)
    ):
        return {
            "notes": cached.get("notes") or [],
            "generated_at": cached.get("generated_at"),
            "stale": False,
        }

    # No new client asks since the last program build → nothing to remind about.
    if not client_lines:
        generated_at = _write_cache(
            coach_id,
            client_id,
            since_at=since_at,
            latest_message_id=latest_message_id,
            message_count=len(windowed),
            notes=[],
        )
        return {"notes": [], "generated_at": generated_at, "stale": False}

    valid_ids = {m["id"] for m in windowed if m["id"]}
    payload = {"messages_oldest_to_newest": windowed}
    try:
        result = await llm_json.chat_json(
            _SYSTEM_PROMPT,
            payload,
            label="coach_program_notes",
            temperature=0.2,
            max_tokens=700,
        )
    except Exception as exc:  # noqa: BLE001 — degrade gracefully, don't block editor
        _LOG.info("program-notes extraction failed client=%s: %s", client_id, exc)
        return {"notes": [], "generated_at": None, "stale": True}

    notes = _clean_notes(result.get("notes"), valid_ids)
    generated_at = _write_cache(
        coach_id,
        client_id,
        since_at=since_at,
        latest_message_id=latest_message_id,
        message_count=len(windowed),
        notes=notes,
    )
    return {"notes": notes, "generated_at": generated_at, "stale": False}
