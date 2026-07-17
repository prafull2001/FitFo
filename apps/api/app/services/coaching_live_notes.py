"""Post-live call notes: transcribe recording → LLM clean → coach dashboard fields."""

from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import httpx

from app.services import llm_json
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_live import (
    _assert_co_host,
    _get_session,
    _list_chat_messages_unchecked,
    _now,
)
from app.services.whisper import WhisperError, transcribe_file

_LOG = logging.getLogger(__name__)

_NOTES_COLS = (
    "id, coach_id, title, status, started_at, ended_at, recording_url, replay_url, "
    "transcript_status, transcript_raw, transcript_clean, transcript_summary, "
    "transcript_key_points, transcript_action_items, transcript_error, "
    "transcript_processed_at, created_at, updated_at"
)

_CLEAN_SYSTEM = """You clean coaching live-call transcripts for a coach dashboard.

Return JSON with keys:
- summary: 2-4 sentence overview of what was covered
- cleaned_transcript: readable transcript (fix filler/stutters, keep meaning; use speaker labels Coach / Audience when clear)
- key_points: array of short bullet strings (max 8)
- action_items: array of short bullet strings the coach or clients should follow up on (max 8)

If the transcript is empty or useless, still return the keys with empty strings/arrays and a brief summary explaining that.
Keep language natural. Do not invent facts not in the transcript or chat."""


class LiveNotesError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _patch_session(session_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    payload = dict(patch)
    payload["updated_at"] = _now().isoformat()
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .update(payload)
        .eq("id", session_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LiveNotesError("session_not_found")
    return rows[0]


def session_notes_payload(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row.get("id"),
        "coach_id": row.get("coach_id"),
        "title": row.get("title"),
        "status": row.get("status"),
        "started_at": row.get("started_at"),
        "ended_at": row.get("ended_at"),
        "recording_url": row.get("recording_url"),
        "replay_url": row.get("replay_url"),
        "transcript_status": row.get("transcript_status") or "none",
        "transcript_raw": row.get("transcript_raw"),
        "transcript_clean": row.get("transcript_clean"),
        "transcript_summary": row.get("transcript_summary"),
        "transcript_key_points": row.get("transcript_key_points") or [],
        "transcript_action_items": row.get("transcript_action_items") or [],
        "transcript_error": row.get("transcript_error"),
        "transcript_processed_at": row.get("transcript_processed_at"),
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def list_coach_call_notes(coach_id: str, *, limit: int = 30) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_NOTES_COLS)
        .eq("coach_id", coach_id)
        .in_("status", ["ended", "cancelled"])
        .order("ended_at", desc=True)
        .limit(max(1, min(limit, 100)))
        .execute()
    )
    return [session_notes_payload(row) for row in (res.data or [])]


def get_session_notes(coach_id: str, session_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LiveNotesError("session_not_found")
    _assert_co_host(coach_id, session)
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_NOTES_COLS)
        .eq("id", session_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LiveNotesError("session_not_found")
    return session_notes_payload(rows[0])


def mark_queued(session_id: str) -> None:
    _patch_session(
        session_id,
        {
            "transcript_status": "queued",
            "transcript_error": None,
        },
    )


def _suffix_from_url_or_type(url: str, content_type: str) -> str:
    path = urlparse(url).path.lower()
    for ext in (".webm", ".m4a", ".mp4", ".mp3", ".wav", ".ogg", ".aac"):
        if path.endswith(ext):
            return ext
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    return {
        "audio/webm": ".webm",
        "video/webm": ".webm",
        "audio/mp4": ".m4a",
        "audio/mpeg": ".mp3",
        "audio/wav": ".wav",
        "audio/ogg": ".ogg",
        "video/mp4": ".mp4",
    }.get(ct, ".webm")


async def _download_recording(url: str) -> tuple[Path, str]:
    timeout = httpx.Timeout(120.0, connect=20.0)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        resp = await client.get(url)
    if resp.status_code != 200:
        raise LiveNotesError(
            "download_failed",
            f"Could not download recording (HTTP {resp.status_code})",
        )
    content = resp.content
    if not content:
        raise LiveNotesError("empty_recording", "Recording file was empty")
    if len(content) > 25 * 1024 * 1024:
        raise LiveNotesError(
            "recording_too_large",
            "Recording is larger than 25 MB — keep lives shorter or use audio-only.",
        )
    suffix = _suffix_from_url_or_type(url, resp.headers.get("content-type") or "")
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    tmp_path = Path(tmp.name)
    try:
        tmp.write(content)
        tmp.close()
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    return tmp_path, suffix


def _chat_excerpt(session_id: str, *, limit: int = 80) -> str:
    try:
        messages = _list_chat_messages_unchecked(session_id)
    except Exception:
        return ""
    lines: List[str] = []
    for msg in messages[-limit:]:
        if msg.get("deleted_at"):
            continue
        role = str(msg.get("sender_role") or "audience")
        name = str(msg.get("display_name") or role).strip()
        body = str(msg.get("message") or "").strip()
        if not body:
            continue
        lines.append(f"{name} ({role}): {body}")
    return "\n".join(lines)


async def process_session(session_id: str) -> Dict[str, Any]:
    """Download recording → Whisper → LLM clean → persist notes."""
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_NOTES_COLS)
        .eq("id", session_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LiveNotesError("session_not_found")
    session = rows[0]
    recording_url = str(session.get("recording_url") or session.get("replay_url") or "").strip()
    if not recording_url:
        _patch_session(
            session_id,
            {
                "transcript_status": "failed",
                "transcript_error": "No recording_url on this session",
            },
        )
        raise LiveNotesError("no_recording", "No recording_url on this session")

    tmp_path: Optional[Path] = None
    try:
        _patch_session(session_id, {"transcript_status": "transcribing", "transcript_error": None})
        tmp_path, _suffix = await _download_recording(recording_url)
        try:
            whisper = await transcribe_file(tmp_path, language="en")
        except WhisperError as exc:
            raise LiveNotesError("transcribe_failed", str(exc)) from exc
        raw_text = str(whisper.get("text") or "").strip()

        _patch_session(
            session_id,
            {
                "transcript_status": "cleaning",
                "transcript_raw": raw_text or None,
            },
        )

        chat = _chat_excerpt(session_id)
        cleaned = await llm_json.chat_json(
            _CLEAN_SYSTEM,
            {
                "title": session.get("title"),
                "raw_transcript": raw_text,
                "live_chat": chat,
            },
            label="live_call_notes",
            temperature=0.3,
            max_tokens=3500,
        )

        summary = str(cleaned.get("summary") or "").strip()
        clean_tx = str(cleaned.get("cleaned_transcript") or "").strip()
        key_points = cleaned.get("key_points")
        action_items = cleaned.get("action_items")
        if not isinstance(key_points, list):
            key_points = []
        if not isinstance(action_items, list):
            action_items = []
        key_points = [str(x).strip() for x in key_points if str(x).strip()][:8]
        action_items = [str(x).strip() for x in action_items if str(x).strip()][:8]

        if not clean_tx and raw_text:
            clean_tx = raw_text
        if not summary:
            summary = "Live call ended. Transcript captured." if raw_text else "No speech captured."

        row = _patch_session(
            session_id,
            {
                "transcript_status": "ready",
                "transcript_raw": raw_text or None,
                "transcript_clean": clean_tx or None,
                "transcript_summary": summary,
                "transcript_key_points": key_points,
                "transcript_action_items": action_items,
                "transcript_error": None,
                "transcript_processed_at": _now().isoformat(),
            },
        )
        return session_notes_payload(row)
    except LiveNotesError as exc:
        _LOG.warning("live notes failed session=%s code=%s", session_id, exc.code)
        try:
            _patch_session(
                session_id,
                {
                    "transcript_status": "failed",
                    "transcript_error": str(exc)[:500],
                },
            )
        except Exception:
            pass
        raise
    except Exception as exc:
        _LOG.exception("live notes crashed session=%s", session_id)
        try:
            _patch_session(
                session_id,
                {
                    "transcript_status": "failed",
                    "transcript_error": str(exc)[:500],
                },
            )
        except Exception:
            pass
        raise LiveNotesError("process_failed", str(exc)) from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)


async def queue_and_process(session_id: str) -> Dict[str, Any]:
    mark_queued(session_id)
    return await process_session(session_id)
