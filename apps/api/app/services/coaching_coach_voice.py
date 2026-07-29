"""Coach voice clones: setup state plus text -> voice-note delivery.

Bridges three pieces:
  * ``coaching_coaches.voice_clone_*`` — which clone belongs to which coach
  * ``elevenlabs_voice``               — cloning and synthesis
  * ``coaching_chat``                  — posting the mp3 into a chat thread

A coach records/uploads a few samples once; after that every voice message is
just typed text rendered in their own voice.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.services import elevenlabs_voice
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_COACH_VOICE_SELECT = (
    "id, name, brand_name, voice_clone_id, voice_clone_name, "
    "voice_clone_created_at, voice_clone_needs_verification"
)

# Flipped once if sql/209_coaching_coach_voice.sql hasn't been applied yet, so a
# deploy that lands ahead of the migration degrades to "no voice" instead of
# 500ing the whole profile panel.
_VOICE_COLUMNS_MISSING = False


def _is_missing_voice_columns(exc: BaseException) -> bool:
    text = str(exc).lower()
    return "voice_clone" in text and (
        "column" in text or "schema cache" in text or "42703" in text
    )


def _mark_voice_columns_missing(exc: BaseException) -> None:
    global _VOICE_COLUMNS_MISSING
    if _VOICE_COLUMNS_MISSING:
        return
    _VOICE_COLUMNS_MISSING = True
    _LOG.warning(
        "coaching_coaches voice columns are missing; coach voice messages are "
        "disabled until apps/api/sql/209_coaching_coach_voice.sql is applied: %s",
        exc,
    )


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _coach_row(coach_id: str) -> Dict[str, Any]:
    global _VOICE_COLUMNS_MISSING
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select(_COACH_VOICE_SELECT)
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        if _is_missing_voice_columns(exc):
            _mark_voice_columns_missing(exc)
            return {}
        raise
    # Migration may land after we first saw the missing columns — clear the
    # sticky flag so the dashboard recovers without an API restart.
    if _VOICE_COLUMNS_MISSING:
        _VOICE_COLUMNS_MISSING = False
        _LOG.info("coaching_coaches voice columns are available; voice setup re-enabled")
    return rows[0] if rows else {}


def _default_voice_name(coach: Dict[str, Any]) -> str:
    for key in ("name", "brand_name"):
        value = (coach.get(key) or "").strip()
        if value:
            return f"{value} (FitFo)"
    return "FitFo coach voice"


def voice_status(coach_id: str) -> Dict[str, Any]:
    """What the dashboard needs to render the voice-setup card."""
    # Probe the schema on every status read until migration 209 is applied —
    # otherwise a sticky _VOICE_COLUMNS_MISSING flag can keep the card dark
    # after the SQL lands without an API restart.
    coach = _coach_row(coach_id)
    provider_ok = elevenlabs_voice.is_configured()
    schema_ok = not _VOICE_COLUMNS_MISSING
    voice_id = (coach.get("voice_clone_id") or "").strip()
    return {
        # Both halves must be in place: the provider key and the schema that
        # stores the resulting voice id.
        "configured": provider_ok and schema_ok,
        "provider_configured": provider_ok,
        "schema_ready": schema_ok,
        "has_voice": bool(voice_id),
        "voice_name": (coach.get("voice_clone_name") or "").strip() or None,
        "created_at": coach.get("voice_clone_created_at"),
        "needs_verification": bool(coach.get("voice_clone_needs_verification")),
        "max_samples": elevenlabs_voice.MAX_SAMPLES,
        "max_characters": elevenlabs_voice.MAX_TTS_CHARS,
    }


def _save_voice(
    coach_id: str,
    *,
    voice_id: Optional[str],
    voice_name: Optional[str],
    needs_verification: bool = False,
) -> None:
    get_coaching_supabase().table("coaching_coaches").update(
        {
            "voice_clone_id": voice_id,
            "voice_clone_name": voice_name,
            "voice_clone_created_at": _now() if voice_id else None,
            "voice_clone_needs_verification": bool(needs_verification),
        }
    ).eq("id", coach_id).execute()


def create_clone(
    coach_id: str,
    *,
    samples: Sequence[Tuple[bytes, Optional[str], Optional[str]]],
    name: Optional[str] = None,
) -> Dict[str, Any]:
    """Clone the coach's voice from samples, replacing any previous clone."""
    validated = elevenlabs_voice.validate_samples(samples)
    coach = _coach_row(coach_id)
    if not coach:
        raise PermissionError("coach_not_found")

    label = (name or "").strip() or _default_voice_name(coach)
    result = elevenlabs_voice.create_voice_clone(
        name=label,
        samples=validated,
        description="FitFo coach voice message clone",
    )

    # Drop the old clone only after the new one exists, so a failed re-clone
    # never leaves the coach without a voice.
    previous = (coach.get("voice_clone_id") or "").strip()
    _save_voice(
        coach_id,
        voice_id=result["voice_id"],
        voice_name=label,
        needs_verification=result["requires_verification"],
    )
    if previous and previous != result["voice_id"]:
        try:
            elevenlabs_voice.delete_voice(previous)
        except Exception as exc:  # noqa: BLE001 — orphaned clone is not fatal
            _LOG.warning("stale ElevenLabs voice %s not deleted: %s", previous, exc)

    return voice_status(coach_id)


def delete_clone(coach_id: str) -> Dict[str, Any]:
    """Remove the coach's clone from ElevenLabs and clear it locally."""
    coach = _coach_row(coach_id)
    voice_id = (coach.get("voice_clone_id") or "").strip()
    if voice_id:
        try:
            elevenlabs_voice.delete_voice(voice_id)
        except elevenlabs_voice.ElevenLabsError as exc:
            # Still clear our pointer — a coach asking to remove their voice
            # should not stay blocked by an upstream hiccup.
            _LOG.warning("ElevenLabs delete failed for %s: %s", voice_id, exc)
    _save_voice(coach_id, voice_id=None, voice_name=None)
    return voice_status(coach_id)


def require_voice_id(coach_id: str) -> str:
    coach = _coach_row(coach_id)
    voice_id = (coach.get("voice_clone_id") or "").strip()
    if not voice_id:
        raise ValueError("no_voice_clone")
    return voice_id


def synthesize_preview(coach_id: str, text: str) -> bytes:
    """Render text in the coach's voice without posting it anywhere."""
    return elevenlabs_voice.synthesize_speech(require_voice_id(coach_id), text)


_VOICE_FILENAME = "voice-message.mp3"


def _synthesize_and_store(coach_id: str, text: str) -> str:
    """Render text in the coach's voice, store the mp3, return its public URL."""
    from app.services import coaching_chat_store

    voice_id = require_voice_id(coach_id)
    audio = elevenlabs_voice.synthesize_speech(voice_id, text)
    return coaching_chat_store.upload_chat_media(
        coach_id,
        audio,
        content_type=elevenlabs_voice.AUDIO_CONTENT_TYPE,
        filename=_VOICE_FILENAME,
    )


def send_voice_message(
    coach_id: str,
    room_id: str,
    *,
    text: str,
    caption: str = "",
) -> Dict[str, Any]:
    """Synthesize ``text`` in the coach's voice and post it to ``room_id``."""
    from app.services import coaching_chat

    media_url = _synthesize_and_store(coach_id, text)
    return coaching_chat.send_room_voice_message_for_coach(
        coach_id,
        room_id,
        media_url=media_url,
        # The transcript rides along as the message caption so the note stays
        # searchable and readable when a client can't play audio.
        content=(caption or text).strip(),
        media_filename=_VOICE_FILENAME,
    )


def send_voice_message_to_clients(
    coach_id: str,
    client_ids: Sequence[str],
    *,
    text: str,
    caption: str = "",
) -> Dict[str, Any]:
    """Synthesize once, then fan the same mp3 out to several direct threads."""
    from app.services import coaching_chat

    unique = [str(cid) for cid in dict.fromkeys(client_ids) if str(cid or "").strip()]
    if not unique:
        raise ValueError("no_clients")

    # One synthesis + one upload for the whole blast — ElevenLabs bills per
    # character, so re-rendering the same script per client would be wasteful.
    media_url = _synthesize_and_store(coach_id, text)
    body = (caption or text).strip()

    sent: List[Dict[str, Any]] = []
    failed: List[str] = []
    for client_id in unique:
        try:
            sent.append(
                coaching_chat.send_direct_voice_message_for_coach(
                    coach_id,
                    client_id,
                    media_url=media_url,
                    content=body,
                    media_filename=_VOICE_FILENAME,
                )
            )
        except Exception as exc:  # noqa: BLE001 — one bad thread shouldn't stop the blast
            failed.append(client_id)
            _LOG.warning(
                "voice message to client %s failed (coach %s): %s",
                client_id,
                coach_id,
                exc,
            )
    if not sent:
        raise ValueError("voice_send_failed")
    return {
        "sent_count": len(sent),
        "failed_client_ids": failed,
        "messages": sent,
        "media_url": media_url,
    }
