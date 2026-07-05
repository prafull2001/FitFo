"""Screenshot / PDF → structured workout draft pipeline.

Extracts plain text from an uploaded image (OpenAI vision) or PDF (pypdf), then
reuses the voice-workout validation path so catalog matching and safety rules stay
identical to spoken imports.
"""

from __future__ import annotations

import base64
import io
import logging
import os
from typing import Mapping, Optional, Sequence

import httpx

from app.services import openai_retry, voice_workout
from app.services.voice_workout import VoiceDraftResult, VoiceWorkoutError

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_VISION_MODEL = "gpt-4.1-mini"

IMAGE_CONTENT_TYPES = frozenset(
    {
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "image/heic",
        "image/heif",
    }
)
PDF_CONTENT_TYPES = frozenset({"application/pdf"})


class DocumentWorkoutError(VoiceWorkoutError):
    """Raised when a document cannot be read or parsed."""


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise DocumentWorkoutError("OPENAI_API_KEY is not set")
    return key


def _vision_model() -> str:
    return (
        os.environ.get("OPENAI_DOCUMENT_WORKOUT_MODEL")
        or os.environ.get("OPENAI_VOICE_WORKOUT_MODEL")
        or DEFAULT_VISION_MODEL
    ).strip()


def extract_text_from_pdf(pdf_bytes: bytes) -> str:
    if not pdf_bytes:
        return ""
    try:
        import pypdf
    except ImportError as exc:
        raise DocumentWorkoutError(
            "PDF import is unavailable on the server. Try a screenshot instead."
        ) from exc

    try:
        reader = pypdf.PdfReader(io.BytesIO(pdf_bytes))
        parts: list[str] = []
        for page in reader.pages:
            text = page.extract_text() or ""
            cleaned = text.strip()
            if cleaned:
                parts.append(cleaned)
        return "\n\n".join(parts).strip()
    except Exception as exc:
        raise DocumentWorkoutError("Couldn't read that PDF. Try a clearer export.") from exc


async def extract_text_from_image(image_bytes: bytes, content_type: str) -> str:
    if not image_bytes:
        return ""

    mime = content_type.lower().split(";")[0].strip() or "image/jpeg"
    if mime not in IMAGE_CONTENT_TYPES:
        mime = "image/jpeg"
    encoded = base64.b64encode(image_bytes).decode("ascii")
    data_url = f"data:{mime};base64,{encoded}"

    payload = {
        "model": _vision_model(),
        "messages": [
            {
                "role": "system",
                "content": (
                    "You extract workout plans from photos and screenshots. "
                    "Return only the workout text you can read — exercise names, "
                    "sets, reps, rest, and notes. Preserve list structure. "
                    "No commentary."
                ),
            },
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            "Extract the full workout from this image as plain text."
                        ),
                    },
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            },
        ],
        "temperature": 0,
        "max_tokens": 2000,
    }
    headers = {
        "Authorization": f"Bearer {_openai_api_key()}",
        "Content-Type": "application/json",
    }
    timeout = httpx.Timeout(90.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info("ai_provider=OpenAI task=document_workout_ocr model=%s", _vision_model())

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post, log_label=f"task=document_workout_ocr model={_vision_model()}"
            )
        except httpx.RequestError as exc:
            raise DocumentWorkoutError(f"OpenAI vision network error: {exc}") from exc

    if resp.status_code != 200:
        body = resp.text[:300] if resp.text else "(empty)"
        raise DocumentWorkoutError(f"OpenAI vision HTTP {resp.status_code}: {body}")

    choices = resp.json().get("choices") or []
    if not choices:
        raise DocumentWorkoutError("OpenAI returned no choices")
    return str((choices[0].get("message") or {}).get("content") or "").strip()


async def create_document_draft(
    file_bytes: bytes,
    *,
    content_type: str,
    source: str,
    profile: Optional[Mapping[str, object]] = None,
    recovery_block: str = "Recovery data unavailable.",
    equipment: Sequence[str] | None = None,
    injuries: Sequence[str] | None = None,
    existing_plan: Optional[Mapping[str, object]] = None,
) -> VoiceDraftResult:
    normalized_type = (content_type or "").lower().split(";")[0].strip()
    if normalized_type in PDF_CONTENT_TYPES:
        extracted = extract_text_from_pdf(file_bytes)
        source_label = "PDF"
    elif normalized_type in IMAGE_CONTENT_TYPES or normalized_type.startswith("image/"):
        extracted = await extract_text_from_image(file_bytes, normalized_type or "image/jpeg")
        source_label = "screenshot"
    else:
        raise DocumentWorkoutError(
            f"Unsupported file type: {content_type or 'unknown'}. Use a photo or PDF."
        )

    if not extracted.strip():
        return VoiceDraftResult(
            success=False,
            transcript="",
            reason="empty_document",
            message=(
                "We couldn't read any workout text in that file. "
                "Try a clearer screenshot or a text-based PDF."
            ),
        )

    transcript = f"[Imported workout notes from {source_label}]\n{extracted.strip()}"
    return await voice_workout.draft_from_transcription(
        {"text": transcript},
        source=source,
        profile=profile,
        recovery_block=recovery_block,
        equipment=equipment,
        injuries=injuries,
        existing_plan=existing_plan,
    )
