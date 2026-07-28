"""ElevenLabs voice cloning + text-to-speech for coach voice messages.

A coach uploads a few samples of themselves talking; we create an Instant Voice
Clone (IVC) at ElevenLabs and store its ``voice_id`` on ``coaching_coaches``.
After that the coach types a message in the dashboard and we synthesize it in
their own voice, upload the mp3 to Supabase Storage, and post it into the chat
thread as an audio attachment.

The API key is server-only — it is never handed to the browser or the app.

Env:
    ELEVENLABS_API_KEY    xi-api-key secret                        [required]
    ELEVENLABS_MODEL_ID   TTS model (default eleven_multilingual_v2) [optional]
    ELEVENLABS_API_BASE   override base URL                         [optional]

REST endpoints used (https://elevenlabs.io/docs):
    POST   /v1/voices/add                 create an instant voice clone
    GET    /v1/voices/{voice_id}          read clone state
    DELETE /v1/voices/{voice_id}          remove the clone
    POST   /v1/text-to-speech/{voice_id}  synthesize mp3
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional, Sequence, Tuple

import httpx

_LOG = logging.getLogger(__name__)

DEFAULT_API_BASE = "https://api.elevenlabs.io"
DEFAULT_MODEL_ID = "eleven_multilingual_v2"
# mp3 44.1kHz 128kbps — plays natively on iOS/Android/browser with no transcode.
OUTPUT_FORMAT = "mp3_44100_128"
AUDIO_CONTENT_TYPE = "audio/mpeg"

# Cloning is a slow multipart upload; synthesis of a long message can take a
# while on the multilingual model. Keep both generous but bounded.
_CLONE_TIMEOUT = httpx.Timeout(120.0)
_TTS_TIMEOUT = httpx.Timeout(120.0)
_READ_TIMEOUT = httpx.Timeout(20.0)

# ElevenLabs accepts up to 25 samples; a handful of clean ones clones better
# than many noisy ones, so the dashboard asks for 1-5.
MAX_SAMPLES = 5
MAX_SAMPLE_BYTES = 10 * 1024 * 1024
MAX_TOTAL_SAMPLE_BYTES = 25 * 1024 * 1024
# Longest message we will synthesize in one go (ElevenLabs bills per character).
MAX_TTS_CHARS = 2500

_ALLOWED_SAMPLE_TYPES = frozenset(
    {
        "audio/mpeg",
        "audio/mp3",
        "audio/mp4",
        "audio/m4a",
        "audio/x-m4a",
        "audio/wav",
        "audio/x-wav",
        "audio/webm",
        "audio/ogg",
        "video/mp4",
        "video/quicktime",
    }
)

_SAMPLE_EXTENSIONS = {
    ".mp3": "audio/mpeg",
    ".m4a": "audio/m4a",
    ".mp4": "audio/mp4",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".mov": "video/quicktime",
}


class ElevenLabsNotConfiguredError(RuntimeError):
    """Raised when ELEVENLABS_API_KEY is missing."""


class ElevenLabsError(RuntimeError):
    """Raised when the ElevenLabs API returns an error."""

    def __init__(self, message: str, *, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def is_configured() -> bool:
    return bool((os.environ.get("ELEVENLABS_API_KEY") or "").strip())


def _api_key() -> str:
    key = (os.environ.get("ELEVENLABS_API_KEY") or "").strip()
    if not key:
        raise ElevenLabsNotConfiguredError(
            "Set ELEVENLABS_API_KEY to enable coach voice messages."
        )
    return key


def _api_base() -> str:
    return (os.environ.get("ELEVENLABS_API_BASE") or DEFAULT_API_BASE).strip().rstrip("/")


def _model_id() -> str:
    return (os.environ.get("ELEVENLABS_MODEL_ID") or DEFAULT_MODEL_ID).strip()


def _headers() -> Dict[str, str]:
    return {"xi-api-key": _api_key()}


def _raise_for_response(response: httpx.Response, *, action: str) -> None:
    """Turn an ElevenLabs error body into a stable, user-safe message."""
    if response.status_code < 400:
        return
    detail = ""
    try:
        payload = response.json()
        raw = payload.get("detail") if isinstance(payload, dict) else None
        if isinstance(raw, dict):
            detail = str(raw.get("message") or raw.get("status") or "")
        elif isinstance(raw, str):
            detail = raw
    except Exception:  # noqa: BLE001 — non-JSON error body
        detail = (response.text or "")[:300]

    status = response.status_code
    if status == 401:
        raise ElevenLabsError("elevenlabs_unauthorized", status_code=502)
    if status == 402 or "subscription" in detail.lower() or "quota" in detail.lower():
        raise ElevenLabsError(f"elevenlabs_quota: {detail}", status_code=402)
    if status == 429:
        raise ElevenLabsError("elevenlabs_rate_limited", status_code=429)
    _LOG.warning("elevenlabs %s failed (%s): %s", action, status, detail)
    raise ElevenLabsError(f"elevenlabs_{action}_failed: {detail or status}", status_code=502)


# ── sample validation ────────────────────────────────────────────────────────


def normalize_sample_content_type(
    content_type: Optional[str], filename: Optional[str] = None
) -> str:
    clean = (content_type or "").split(";", 1)[0].strip().lower()
    if clean in _ALLOWED_SAMPLE_TYPES:
        return "audio/mpeg" if clean == "audio/mp3" else clean
    lower = (filename or "").lower()
    for extension, mapped in _SAMPLE_EXTENSIONS.items():
        if lower.endswith(extension):
            return mapped
    return clean


def validate_samples(
    samples: Sequence[Tuple[bytes, Optional[str], Optional[str]]],
) -> List[Tuple[bytes, str, str]]:
    """Check (data, filename, content_type) triples destined for a clone.

    Returns normalized (data, filename, content_type) tuples.
    """
    if not samples:
        raise ValueError("no_samples")
    if len(samples) > MAX_SAMPLES:
        raise ValueError("too_many_samples")

    total = 0
    out: List[Tuple[bytes, str, str]] = []
    for index, (data, filename, content_type) in enumerate(samples):
        if not data:
            raise ValueError("empty_sample")
        if len(data) > MAX_SAMPLE_BYTES:
            raise ValueError("sample_too_large")
        total += len(data)
        if total > MAX_TOTAL_SAMPLE_BYTES:
            raise ValueError("samples_too_large")
        normalized = normalize_sample_content_type(content_type, filename)
        if normalized not in _ALLOWED_SAMPLE_TYPES:
            raise ValueError("unsupported_sample_type")
        safe_name = (filename or "").strip() or f"sample-{index + 1}.m4a"
        out.append((data, safe_name, normalized))
    return out


# ── voice clone lifecycle ────────────────────────────────────────────────────


def create_voice_clone(
    *,
    name: str,
    samples: Sequence[Tuple[bytes, str, str]],
    description: Optional[str] = None,
    remove_background_noise: bool = True,
) -> Dict[str, Any]:
    """Create an Instant Voice Clone. Returns {voice_id, requires_verification}."""
    files = [
        ("files", (filename, data, content_type))
        for data, filename, content_type in samples
    ]
    form: Dict[str, str] = {
        "name": (name or "Coach voice").strip()[:100],
        # Background noise from phone recordings badly degrades IVC quality.
        "remove_background_noise": "true" if remove_background_noise else "false",
    }
    if description:
        form["description"] = description.strip()[:500]

    with httpx.Client(timeout=_CLONE_TIMEOUT) as client:
        response = client.post(
            f"{_api_base()}/v1/voices/add",
            headers=_headers(),
            data=form,
            files=files,
        )
    _raise_for_response(response, action="clone")

    payload = response.json() if response.content else {}
    voice_id = str(payload.get("voice_id") or "").strip()
    if not voice_id:
        raise ElevenLabsError("elevenlabs_clone_failed: no voice_id returned")
    return {
        "voice_id": voice_id,
        "requires_verification": bool(payload.get("requires_verification")),
    }


def get_voice(voice_id: str) -> Optional[Dict[str, Any]]:
    """Read a clone's current state; None when it no longer exists."""
    with httpx.Client(timeout=_READ_TIMEOUT) as client:
        response = client.get(
            f"{_api_base()}/v1/voices/{voice_id}", headers=_headers()
        )
    if response.status_code == 404:
        return None
    _raise_for_response(response, action="get_voice")
    return response.json() if response.content else None


def delete_voice(voice_id: str) -> bool:
    """Remove a clone at ElevenLabs. Treats 404 as already deleted."""
    with httpx.Client(timeout=_READ_TIMEOUT) as client:
        response = client.delete(
            f"{_api_base()}/v1/voices/{voice_id}", headers=_headers()
        )
    if response.status_code == 404:
        return True
    _raise_for_response(response, action="delete_voice")
    return True


# ── synthesis ────────────────────────────────────────────────────────────────


def synthesize_speech(
    voice_id: str,
    text: str,
    *,
    stability: float = 0.5,
    similarity_boost: float = 0.85,
    speed: float = 1.0,
) -> bytes:
    """Render ``text`` in the cloned voice and return mp3 bytes."""
    clean = (text or "").strip()
    if not clean:
        raise ValueError("empty_text")
    if len(clean) > MAX_TTS_CHARS:
        raise ValueError("text_too_long")

    body: Dict[str, Any] = {
        "text": clean,
        "model_id": _model_id(),
        "output_format": OUTPUT_FORMAT,
        "voice_settings": {
            # Higher similarity keeps the coach's timbre; moderate stability
            # keeps delivery natural instead of monotone.
            "stability": stability,
            "similarity_boost": similarity_boost,
            "speed": speed,
            "use_speaker_boost": True,
        },
    }
    with httpx.Client(timeout=_TTS_TIMEOUT) as client:
        response = client.post(
            f"{_api_base()}/v1/text-to-speech/{voice_id}",
            headers={**_headers(), "Content-Type": "application/json"},
            json=body,
        )
    _raise_for_response(response, action="tts")

    audio = response.content or b""
    if not audio:
        raise ElevenLabsError("elevenlabs_tts_failed: empty audio")
    return audio
