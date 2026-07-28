"""Coach voice-clone endpoints (ElevenLabs).

Gated by require_coach (X-Coach-Token). The dashboard uses these to set up the
coach's cloned voice once, preview it, and then send typed messages to clients
as voice notes in that voice. The ElevenLabs key never leaves the server.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.services import coaching_coach_voice, elevenlabs_voice
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching/me/voice", tags=["coaching-voice"])

# Errors safe to hand back verbatim to the dashboard.
_CLIENT_ERRORS = {
    "no_samples",
    "too_many_samples",
    "empty_sample",
    "sample_too_large",
    "samples_too_large",
    "unsupported_sample_type",
    "no_voice_clone",
    "empty_text",
    "text_too_long",
    "no_clients",
    "voice_send_failed",
}


class PreviewRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=elevenlabs_voice.MAX_TTS_CHARS)


class SendRoomVoiceRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=elevenlabs_voice.MAX_TTS_CHARS)
    caption: str = Field(default="", max_length=5000)


class SendClientsVoiceRequest(BaseModel):
    client_ids: List[str] = Field(..., min_length=1, max_length=500)
    text: str = Field(..., min_length=1, max_length=elevenlabs_voice.MAX_TTS_CHARS)
    caption: str = Field(default="", max_length=5000)


def _raise_voice_error(exc: Exception) -> HTTPException:
    """Normalize service/provider failures into HTTP responses."""
    if isinstance(exc, elevenlabs_voice.ElevenLabsNotConfiguredError):
        return HTTPException(status_code=503, detail="voice_not_configured")
    if isinstance(exc, elevenlabs_voice.ElevenLabsError):
        return HTTPException(status_code=exc.status_code, detail=str(exc))
    if isinstance(exc, ValueError) and str(exc) in _CLIENT_ERRORS:
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, PermissionError):
        return HTTPException(status_code=404, detail=str(exc) or "not_found")
    _LOG.exception("coach voice request failed")
    return HTTPException(status_code=500, detail="voice_error")


@router.get("")
def get_voice_status(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Voice-setup state for the dashboard card."""
    try:
        return coaching_coach_voice.voice_status(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _raise_voice_error(exc) from exc


@router.post("/clone", status_code=201)
async def create_voice_clone(
    coach: Dict[str, Any] = Depends(require_coach),
    name: Optional[str] = Form(default=None),
    files: List[UploadFile] = File(...),
) -> Dict[str, Any]:
    """Clone the coach's voice from 1-5 audio samples."""
    if len(files) > elevenlabs_voice.MAX_SAMPLES:
        raise HTTPException(status_code=400, detail="too_many_samples")
    try:
        samples = [
            (await upload.read(), upload.filename, upload.content_type)
            for upload in files
        ]
        return coaching_coach_voice.create_clone(
            str(coach["id"]), samples=samples, name=name
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _raise_voice_error(exc) from exc


@router.delete("", status_code=200)
def delete_voice_clone(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_coach_voice.delete_clone(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _raise_voice_error(exc) from exc


@router.post("/preview")
def preview_voice(
    body: PreviewRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Response:
    """Render text in the coach's voice and stream the mp3 back (not posted)."""
    try:
        audio = coaching_coach_voice.synthesize_preview(str(coach["id"]), body.text)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _raise_voice_error(exc) from exc
    return Response(
        content=audio,
        media_type=elevenlabs_voice.AUDIO_CONTENT_TYPE,
        headers={"Cache-Control": "no-store"},
    )


@router.post("/rooms/{room_id}/messages", status_code=201)
def send_room_voice_message(
    room_id: str,
    body: SendRoomVoiceRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Send a typed message to a room as a voice note in the coach's voice."""
    try:
        message = coaching_coach_voice.send_voice_message(
            str(coach["id"]), room_id, text=body.text, caption=body.caption
        )
        return {"message": message}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _raise_voice_error(exc) from exc


@router.post("/clients/messages", status_code=201)
def send_clients_voice_message(
    body: SendClientsVoiceRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Send one voice note to many clients' direct threads (single synthesis)."""
    try:
        return coaching_coach_voice.send_voice_message_to_clients(
            str(coach["id"]),
            body.client_ids,
            text=body.text,
            caption=body.caption,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _raise_voice_error(exc) from exc
